import { createHash, randomUUID } from 'node:crypto';

const pollInterval = 30_000;
const writeDelay = 1_000;
const parallelWrites = 10;
const fullReadInterval = 10 * 60_000;
// Identifica la última vez que se vaciaron los datos. Una base anterior no vuelve a subirse.
const resetPath = 'sistema/reinicio';

// SQLite atiende la app aunque no haya internet. Firestore conserva los datos para todas las PC.
// Por cada documento se recuerda la versión de la nube y el contenido de la última coincidencia.
//
// Cada colección define:
//   name, fields     nombre en Firestore y campos que se comparan
//   list, get        contenido local
//   read             valida un documento de la nube o lanza un error
//   merge            resuelve un documento que cambió en los dos lugares
//   write            guarda en SQLite. Devuelve false para reintentar en la próxima consulta
//   refresh          vuelve a leer toda la colección al abrir la app
//   remove           borra en SQLite. Si existe, la nube manda: lo que se borra allí se borra aquí, y al revés
//   tombstone        contenido que marca en la nube un documento eliminado
//   compare          orden en que se aplican los documentos
// Las colecciones se aplican y suben en orden. Las que dependen de otras van después.
export function createCloudSync(db, { cloud, collections, storage, resetRequest, onReady, onChange, log = console.log, warn = console.error, refreshDelay = 30_000 }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS cloud_links (
      path TEXT PRIMARY KEY,
      version TEXT NOT NULL,
      digest TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS cloud_state (
      name TEXT PRIMARY KEY,
      value TEXT NOT NULL
    ) STRICT;
  `);
  const findLink = db.prepare('SELECT version, digest FROM cloud_links WHERE path = ?');
  const listLinks = db.prepare("SELECT path, digest FROM cloud_links WHERE path LIKE ? || '/%'");
  const saveLink = db.prepare(`INSERT INTO cloud_links (path, version, digest) VALUES (?, ?, ?)
    ON CONFLICT(path) DO UPDATE SET version = excluded.version, digest = excluded.digest`);
  const removeLink = db.prepare('DELETE FROM cloud_links WHERE path = ?');
  const readState = db.prepare('SELECT value FROM cloud_state WHERE name = ?');
  const saveState = db.prepare(`INSERT INTO cloud_state (name, value) VALUES (?, ?)
    ON CONFLICT(name) DO UPDATE SET value = excluded.value`);
  const removeState = db.prepare('DELETE FROM cloud_state WHERE name = ?');
  const countChanges = db.prepare('SELECT total_changes() AS count');

  // Los documentos con datos inválidos se dejan intactos hasta que alguien los corrija.
  const rejected = new Set();
  const deferred = new Set();
  const cursors = new Map();
  const fullReads = new Map();
  let scannedChanges;
  let connected = false;
  let ready = false;
  let lastProblem;
  let running;
  let timer;
  let closed = false;
  let runAgain = false;

  // Con la llave de otro proyecto se vuelve a comparar todo.
  const project = readState.get('project')?.value;
  if (project !== cloud.project) {
    if (project) db.exec('DELETE FROM cloud_links; DELETE FROM cloud_state;');
    saveState.run('project', cloud.project);
  }
  for (const { name, refresh } of collections) if (!refresh) cursors.set(name, readState.get(`cursor/${name}`)?.value);

  const digest = ({ fields }, data) =>
    createHash('sha256').update(JSON.stringify(fields.map((field) => data[field]))).digest('base64url');

  function transaction(write) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = write();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function readDocument(collection, document) {
    const path = `${collection.name}/${document.id}`;
    try {
      const data = collection.read(document);
      rejected.delete(path);
      return data;
    } catch (error) {
      if (!rejected.has(path)) log(`No se pudo usar ${path} de Firebase: ${error.message}`);
      rejected.add(path);
      return null;
    }
  }

  // Devuelve true si cambió el contenido local.
  function apply(collection, document) {
    const { id, version } = document;
    const path = `${collection.name}/${id}`;
    const link = findLink.get(path);
    deferred.delete(path);
    if (link?.version === version) return false;
    const incoming = readDocument(collection, document);
    if (!incoming) return false;

    const local = collection.get(id) ?? (link && collection.tombstone);
    if (link && !local && collection.remove) {
      // Se eliminó aquí mientras otra PC lo editaba. Se conserva la eliminación pendiente.
      saveLink.run(path, version, link.digest);
      return false;
    }
    const incomingDigest = digest(collection, incoming);
    const localDigest = local && digest(collection, local);
    const changedHere = local && local !== collection.tombstone && localDigest !== link?.digest;
    const next = changedHere && localDigest !== incomingDigest
      ? collection.merge({ id, local, incoming, linked: Boolean(link) }) : incoming;
    const changed = digest(collection, next) !== localDigest;
    if (changed && collection.write(id, next) === false) {
      deferred.add(path);
      return false;
    }
    saveLink.run(path, version, incomingDigest);
    return changed;
  }

  // Devuelve true si se borró contenido local.
  function applyRemoval(collection, path) {
    removeLink.run(path);
    const id = path.slice(collection.name.length + 1);
    if (!collection.remove || !collection.get(id)) return false;
    collection.remove(id);
    return true;
  }

  // Una consulta por fecha no muestra lo borrado ni lo editado a mano en la consola.
  function needsFullRead({ name, remove }) {
    return !cursors.get(name) || (remove && Date.now() - (fullReads.get(name) ?? 0) >= fullReadInterval);
  }

  async function download() {
    // Se lee en orden inverso: quien subió un documento ya había subido aquellos de los que depende.
    const downloads = [];
    for (const collection of collections) downloads.unshift({ collection, full: needsFullRead(collection), startedAt: Date.now() });
    for (const item of downloads) {
      item.documents = await cloud.list(item.collection.name, item.full ? undefined : cursors.get(item.collection.name));
      if (closed) return;
    }

    const changed = new Set();
    transaction(() => {
      for (const { collection, documents, full, startedAt } of downloads.reverse()) {
        const { name, compare } = collection;
        const cursor = cursors.get(name);
        if (full) {
          fullReads.set(name, startedAt);
          // Una colección vacía indica una base nueva o borrada por error: se recupera desde esta copia.
          const existing = new Set(documents.map(({ id }) => `${name}/${id}`));
          for (const { path } of listLinks.all(name)) {
            if (existing.has(path)) continue;
            if (!existing.size) removeLink.run(path);
            else if (applyRemoval(collection, path)) changed.add(name);
          }
        }
        let latest = cursor;
        let waiting = false;
        for (const document of compare ? documents.toSorted(compare) : documents) {
          if (apply(collection, document)) changed.add(name);
          waiting ||= deferred.has(`${name}/${document.id}`);
          if (document.updatedAt && (!latest || document.updatedAt > latest)) latest = document.updatedAt;
        }
        // Lo que quedó pendiente se vuelve a leer en la próxima consulta.
        if (waiting || latest === cursor) continue;
        cursors.set(name, latest);
        saveState.run(`cursor/${name}`, latest);
      }
    });
    if (changed.size) onChange(changed);
  }

  function pendingUploads(collection) {
    const { name, tombstone, remove } = collection;
    const documents = collection.list();
    if (tombstone || remove) {
      const existing = new Set(documents.map(({ id }) => `${name}/${id}`));
      for (const { path } of listLinks.all(name)) {
        if (!existing.has(path)) documents.push({ id: path.slice(name.length + 1), data: tombstone });
      }
    }
    return documents.flatMap(({ id, data }) => {
      const path = `${name}/${id}`;
      const link = findLink.get(path);
      const contentDigest = data && digest(collection, data);
      if (link?.digest === contentDigest || rejected.has(path) || deferred.has(path)) return [];
      return [{ collection, path, data, version: link?.version, contentDigest }];
    });
  }

  async function save({ collection, path, data, version, contentDigest }) {
    try {
      if (!data) {
        await cloud.remove(path, version);
        if (!closed) removeLink.run(path);
        return;
      }
      const savedVersion = await cloud.save(path, data, version);
      if (!closed) saveLink.run(path, savedVersion, contentDigest);
    } catch (error) {
      if (error.kind !== 'conflict') throw error;
      // Otra PC guardó primero. Se combina con su versión y se sube en la próxima vuelta.
      const document = await cloud.get(path);
      if (closed) return;
      const changed = transaction(() => {
        return document ? apply(collection, document) : applyRemoval(collection, path);
      });
      if (changed) onChange(new Set([collection.name]));
      runAgain = true;
    }
  }

  async function upload() {
    const { count } = countChanges.get();
    if (count === scannedChanges) return;
    const pending = collections.map(pendingUploads);
    scannedChanges = count;
    for (const uploads of pending) {
      while (uploads.length && !closed) await Promise.all(uploads.splice(0, parallelWrites).map(save));
    }
  }

  function reportProblem(error) {
    const setup = error.kind === 'setup';
    const problem = setup ? error.message : 'offline';
    if (problem === lastProblem) return;
    lastProblem = problem;
    connected = false;
    if (setup) warn(`Los datos no se están guardando en Firebase. ${error.message}`);
    else log(`Sin conexión con Firebase. Los datos siguen en esta PC y se subirán al reconectar. ${error.message}`);
  }

  // Guarda un respaldo y deja la base vacía. El respaldo queda listo para usarse como base si se quiere volver atrás.
  function clearLocal(id, emptying) {
    const backup = storage.hasData() ? storage.backup((copy) => {
      copy.exec('DELETE FROM cloud_links; DELETE FROM cloud_state;');
      copy.prepare("INSERT INTO cloud_state (name, value) VALUES ('reset', ?)").run(id);
    }) : null;
    transaction(() => {
      storage.clear();
      saveState.run('project', cloud.project);
      saveState.run('reset', id);
      if (emptying) saveState.run('emptying', id);
    });
    for (const memory of [rejected, deferred, cursors, fullReads]) memory.clear();
    scannedChanges = undefined;
    connected = false;
    onChange(new Set(collections.map(({ name }) => name)));
    return backup;
  }

  async function saveReset(id, ready) {
    const current = await cloud.get(resetPath);
    await cloud.save(resetPath, { id, ready }, current?.version);
  }

  async function emptyCloud() {
    for (const { name } of collections) {
      for (let documents = await cloud.list(name); documents.length; documents = await cloud.list(name)) {
        while (documents.length) {
          await Promise.all(documents.splice(0, parallelWrites).map(({ id, version }) =>
            cloud.remove(`${name}/${id}`, version).catch((error) => {
              // Si cambió mientras se vaciaba, la siguiente lectura lo encuentra de nuevo.
              if (error.kind !== 'conflict') throw error;
            })));
        }
      }
    }
  }

  // Devuelve false mientras otra PC está vaciando Firebase.
  async function checkReset() {
    if (resetRequest?.pending()) {
      // Trae antes lo que falte para que también quede en el respaldo.
      await download();
      if (closed) return false;
      const backup = clearLocal(randomUUID(), true);
      resetRequest.done();
      log(`La app quedó en cero.${backup ? ` El respaldo está en ${backup}` : ''}`);
    }
    const emptying = readState.get('emptying')?.value;
    if (emptying) {
      await saveReset(emptying, false);
      await emptyCloud();
      await saveReset(emptying, true);
      removeState.run('emptying');
    }
    const reset = (await cloud.get(resetPath))?.data;
    if (closed || !reset || reset.id === readState.get('reset')?.value) return !closed;
    if (!reset.ready) return false;
    const backup = clearLocal(reset.id);
    if (backup) warn(`Los datos del equipo se vaciaron desde otra PC. Los que tenía esta quedaron en ${backup}`);
    return true;
  }

  async function synchronize() {
    try {
      if (!await checkReset()) return;
      if (!ready) {
        // Desde aquí lo que se añada ya no se borra por un vaciado anterior.
        ready = true;
        onReady?.();
      }
      await download();
      if (closed) return;
      await upload();
      if (closed || connected) return;
      connected = true;
      lastProblem = undefined;
      log(`Firebase conectado. ${collections.map(({ name, list }) => `${name}: ${list().length}`).join(', ')}.`);
    } catch (error) {
      if (closed) return;
      scannedChanges = undefined;
      reportProblem(error);
    }
  }

  function schedule(delay) {
    clearTimeout(timer);
    if (!closed) timer = setTimeout(sync, delay).unref();
  }

  function sync() {
    if (closed) return Promise.resolve();
    running ??= synchronize().finally(() => {
      running = undefined;
      schedule(runAgain ? writeDelay : pollInterval);
      runAgain = false;
    });
    return running;
  }

  function notify() {
    if (running) runAgain = true;
    else schedule(writeDelay);
  }

  return {
    sync,
    // Devuelve si se pudo comparar esta base con la nube.
    async connect() {
      await sync();
      return connected;
    },
    // Un cambio que llega durante una vuelta se sube en la siguiente.
    notify,
    // Busca en una colección lo borrado o editado a mano en la consola.
    refresh(name) {
      const recent = Date.now() - (fullReads.get(name) ?? 0) < refreshDelay;
      fullReads.delete(name);
      // Si acaba de leerse, espera a la próxima consulta.
      if (!recent) notify();
    },
    close() {
      closed = true;
      clearTimeout(timer);
      cloud.close();
    },
  };
}
