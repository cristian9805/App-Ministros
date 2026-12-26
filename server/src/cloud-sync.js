// Motor de sincronización entre SQLite y Firestore. No conoce los datos: cada colección describe los suyos
// en team-sync.js y song-sync.js. Las reglas para quien usa la app están en el README principal.

import { createHash, randomUUID } from 'node:crypto';

const pollInterval = 60_000;
const writeDelay = 1_000;
const parallelWrites = 10;
// Lo editado a mano en la consola solo se ve al leer la colección completa. Las colecciones grandes
// se leen con menos frecuencia para no agotar la cuota diaria de Firestore.
const fullReadInterval = 10 * 60_000;
const fullReadTimePerDocument = 40_000;
// Identifica la última vez que se vaciaron los datos. Una base anterior no vuelve a subirse.
const resetPath = 'sistema/reinicio';

// SQLite atiende la app aunque no haya internet. Firestore conserva los datos para todas las PC.
// Por cada documento se recuerda la versión de la nube y el contenido de la última coincidencia.
//
// Cada colección define:
//   name, fields     nombre en Firestore y campos que se comparan
//   optional         campos añadidos después. Solo se comparan si tienen valor, así lo ya sincronizado no se sube otra vez
//   list, get        contenido local
//   read             valida un documento de la nube o lanza un error
//   merge            resuelve un documento que cambió en los dos lugares
//   write            guarda en SQLite. Devuelve false para reintentar en la próxima consulta
//   refresh          vuelve a leer toda la colección al abrir la app
//   remove           borra en SQLite. Si existe, lo que se borra en la nube se borra aquí, y al revés.
//                    Devuelve false si el documento está en uso y hay que esperar
//   recover          si la colección aparece vacía en la nube, la recupera desde esta copia
//   compare          orden en que se aplican los documentos
// Las colecciones se aplican y suben en orden. Las que dependen de otras van después.
export function createCloudSync(db, { cloud, collections, storage, resetRequest, onReady, onChange, log = console.log, warn = console.error, refreshDelay = 10_000 }) {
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

  const digest = ({ fields, optional = [] }, data) => createHash('sha256').update(JSON.stringify([
    ...fields.map((field) => data[field]),
    ...optional.filter((field) => data[field]).map((field) => ({ [field]: data[field] })),
  ])).digest('base64url');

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
    if (collection.remove && (document.data.deleted || document.data.deletedAt)) {
      // Las primeras versiones dejaban una marca. Al no tener contenido local, el documento se borra en la próxima subida.
      const removed = collection.get(id) && collection.remove(id) !== false;
      saveLink.run(path, version, '');
      return Boolean(removed);
    }
    const incoming = readDocument(collection, document);
    if (!incoming) return false;

    const local = collection.get(id);
    if (link && !local && collection.remove) {
      // Se eliminó aquí mientras otra PC lo editaba. Se conserva la eliminación pendiente.
      saveLink.run(path, version, link.digest);
      return false;
    }
    const incomingDigest = digest(collection, incoming);
    const localDigest = local && digest(collection, local);
    const changedHere = local && localDigest !== link?.digest;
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
    const id = path.slice(collection.name.length + 1);
    const existed = Boolean(collection.remove && collection.get(id));
    // El enlace se conserva mientras el documento siga en uso, para volver a intentarlo.
    if (existed && collection.remove(id) === false) return false;
    removeLink.run(path);
    return existed;
  }

  // Una consulta por fecha no muestra lo borrado ni lo editado a mano en la consola.
  // Contar los documentos cuesta una lectura y revela si falta alguno.
  async function needsFullRead({ name, remove }) {
    if (!cursors.get(name)) return true;
    if (!remove) return false;
    const known = new Set(listLinks.all(name).map(({ path }) => path));
    const interval = Math.max(fullReadInterval, known.size * fullReadTimePerDocument);
    if (Date.now() - (fullReads.get(name) ?? 0) >= interval) return true;
    for (const path of [...rejected, ...deferred]) if (path.startsWith(`${name}/`)) known.add(path);
    return await cloud.count(name) !== known.size;
  }

  // Una base de Firestore recién creada no tiene nada. Si hay otros datos, la colección se vació a propósito.
  async function wasEmptied({ name, remove, recover }) {
    if (!remove || recover || !listLinks.all(name).length) return false;
    for (const other of collections) if (other.name !== name && await cloud.count(other.name)) return true;
    return false;
  }

  async function download() {
    // Se lee en orden inverso: quien subió un documento ya había subido aquellos de los que depende.
    const downloads = [];
    for (const collection of collections) {
      const startedAt = Date.now();
      downloads.unshift({ collection, full: await needsFullRead(collection), startedAt });
    }
    for (const item of downloads) {
      item.documents = await cloud.list(item.collection.name, item.full ? undefined : cursors.get(item.collection.name));
      if (item.full && !item.documents.length) item.emptied = await wasEmptied(item.collection);
      if (closed) return;
    }

    const changed = new Set();
    transaction(() => {
      for (const { collection, documents, full, emptied, startedAt } of downloads.reverse()) {
        const { name, compare } = collection;
        const cursor = cursors.get(name);
        if (full) {
          fullReads.set(name, startedAt);
          const existing = new Set(documents.map(({ id }) => `${name}/${id}`));
          for (const path of rejected) if (path.startsWith(`${name}/`) && !existing.has(path)) rejected.delete(path);
          for (const { path } of listLinks.all(name)) {
            if (existing.has(path)) continue;
            if (!existing.size && !emptied) removeLink.run(path);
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
    const { name, remove } = collection;
    const documents = collection.list();
    if (remove) {
      const existing = new Set(documents.map(({ id }) => `${name}/${id}`));
      for (const { path } of listLinks.all(name)) {
        if (!existing.has(path)) documents.push({ id: path.slice(name.length + 1) });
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
      // Un documento en uso que se borró en la nube espera a la próxima consulta.
      if (document || changed) runAgain = true;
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
      return connected && !closed;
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
