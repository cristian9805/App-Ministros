import { createHash, randomUUID } from 'node:crypto';
import { setlistLimit } from './repertoire-store.js';

const songsCollection = 'canciones';
const setlistPath = 'listas/servicio';
const pollInterval = 30_000;
const writeDelay = 1_000;
const titleLimit = 120;
const copySuffix = ' (otra versión)';

const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('base64url');
const songPath = (id) => `${songsCollection}/${id}`;
const songDigest = ({ title, artist, externalUrl, tone, mode, capo, source }) =>
  digest([title, artist, externalUrl, tone, mode, capo, source]);

// SQLite atiende la app aunque no haya internet. Firestore guarda las canciones y la lista para todas las PC.
// Por cada documento se recuerda la versión de la nube y el contenido local de la última coincidencia.
export function createSongSync(db, { cloud, repertoire, validateSong, canUseSetlist, onChange, log = console.log, warn = console.error }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS cloud_links (
      path TEXT PRIMARY KEY,
      version TEXT NOT NULL,
      digest TEXT NOT NULL
    ) STRICT;
  `);
  const findLink = db.prepare('SELECT version, digest FROM cloud_links WHERE path = ?');
  const listLinks = db.prepare('SELECT path FROM cloud_links');
  const saveLink = db.prepare(`INSERT INTO cloud_links (path, version, digest) VALUES (?, ?, ?)
    ON CONFLICT(path) DO UPDATE SET version = excluded.version, digest = excluded.digest`);
  const removeLink = db.prepare('DELETE FROM cloud_links WHERE path = ?');

  // Los documentos con datos inválidos se dejan intactos hasta que alguien los corrija.
  const rejected = new Set();
  let since;
  let setlistPending = false;
  let connected = false;
  let lastProblem;
  let running;
  let timer;
  let closed = false;

  function readSong({ id, data }) {
    try {
      if (!/^[a-z0-9-]{1,64}$/u.test(id)) throw new Error('El identificador no es válido.');
      const { title, artist = '', externalUrl = '', tone, mode, capo = 0, source } = data;
      rejected.delete(id);
      return validateSong({ title, artist, externalUrl, tone, mode, capo, source });
    } catch (error) {
      if (!rejected.has(id)) log(`La canción ${id} de Firebase no se pudo usar: ${error.message}`);
      rejected.add(id);
      return null;
    }
  }

  function applySong(document) {
    const { id, version, data } = document;
    const link = findLink.get(songPath(id));
    if (link?.version === version) return false;
    const song = readSong(document);
    if (!song) return false;

    const local = repertoire.get(id);
    const incoming = songDigest(song);
    saveLink.run(songPath(id), version, incoming);
    const current = local && songDigest(local);
    if (current === incoming) return false;
    if (local && current !== link?.digest) {
      // En la primera conexión, una canción que nunca se editó cede ante la editada.
      if (!link && data.revision === 1 && local.revision > 1) return false;
      // Si se editó en los dos lugares, se conservan ambas versiones.
      if (link || local.revision > 1 || data.revision === 1) {
        repertoire.saveCopy(randomUUID(), { ...local, title: local.title.slice(0, titleLimit - copySuffix.length) + copySuffix });
      }
    }
    repertoire.replace(id, song);
    return true;
  }

  function applySetlist(document) {
    setlistPending = false;
    const link = findLink.get(setlistPath);
    if (!document || link?.version === document.version) return false;
    if (!Array.isArray(document.data.songIds)) {
      // Una lista ilegible se reemplaza por la de esta PC.
      saveLink.run(setlistPath, document.version, '');
      return false;
    }

    const incoming = [...new Set(document.data.songIds)]
      .filter((id) => typeof id === 'string' && repertoire.get(id)).slice(0, setlistLimit);
    const { songIds, revision } = repertoire.getSetlist();
    let next = incoming;
    if (digest(songIds) !== link?.digest && (link || revision > 1)) {
      // La lista inicial de una instalación cede ante la que ya se organizó. Dos listas editadas se combinan.
      next = !link && document.data.revision === 1
        ? songIds : [...new Set([...incoming, ...songIds])].slice(0, setlistLimit);
    }
    // Una canción en pantalla no se retira de la lista. Se vuelve a intentar en la próxima consulta.
    if (!canUseSetlist(next)) {
      setlistPending = true;
      return false;
    }
    saveLink.run(setlistPath, document.version, digest(incoming));
    return digest(next) !== digest(songIds) && repertoire.updateSetlist(next, revision);
  }

  async function download() {
    // La lista se lee primero: quien la guardó ya había subido sus canciones.
    const setlist = await cloud.get(setlistPath);
    const documents = await cloud.list(songsCollection, since);
    if (closed) return;
    let changed = false;
    db.exec('BEGIN IMMEDIATE');
    try {
      if (!since) {
        // Un documento borrado en la consola se vuelve a subir desde esta copia.
        const existing = new Set(documents.map(({ id }) => songPath(id)));
        if (setlist) existing.add(setlistPath);
        for (const { path } of listLinks.all()) if (!existing.has(path)) removeLink.run(path);
      }
      for (const document of documents) changed = applySong(document) || changed;
      changed = applySetlist(setlist) || changed;
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    for (const { updatedAt } of documents) if (updatedAt && (!since || updatedAt > since)) since = updatedAt;
    if (changed) onChange();
  }

  async function save(path, contentDigest, data) {
    const link = findLink.get(path);
    if (link?.digest === contentDigest) return;
    try {
      const version = await cloud.save(path, data, link?.version);
      if (!closed) saveLink.run(path, version, contentDigest);
    } catch (error) {
      if (error.kind !== 'conflict') throw error;
      // Otra PC guardó primero. La próxima consulta compara todo antes de volver a subir.
      since = undefined;
    }
  }

  async function upload() {
    for (const { id, ...song } of repertoire.all()) {
      if (closed) return;
      if (!rejected.has(id)) await save(songPath(id), songDigest(song), song);
    }
    if (closed || setlistPending) return;
    const { songIds, revision } = repertoire.getSetlist();
    await save(setlistPath, digest(songIds), { songIds, revision });
  }

  function reportProblem(error) {
    const setup = error.kind === 'setup';
    const problem = setup ? error.message : 'offline';
    if (problem === lastProblem) return;
    lastProblem = problem;
    connected = false;
    if (setup) warn(`Las canciones no se están guardando en Firebase. ${error.message}`);
    else log(`Sin conexión con Firebase. Las canciones siguen en esta PC y se subirán al reconectar. ${error.message}`);
  }

  async function synchronize() {
    try {
      await download();
      await upload();
      if (closed || connected) return;
      connected = true;
      lastProblem = undefined;
      log(`Firebase conectado. ${repertoire.all().length} canciones sincronizadas.`);
    } catch (error) {
      if (!closed) reportProblem(error);
    }
  }

  function schedule(delay) {
    clearTimeout(timer);
    if (!closed) timer = setTimeout(sync, delay).unref();
  }

  // Un cambio que llega durante una consulta se sube en la siguiente.
  let changedWhileRunning = false;
  function sync() {
    if (closed) return Promise.resolve();
    running ??= synchronize().finally(() => {
      running = undefined;
      schedule(changedWhileRunning ? writeDelay : pollInterval);
      changedWhileRunning = false;
    });
    return running;
  }

  return {
    sync,
    notify() {
      if (running) changedWhileRunning = true;
      else schedule(writeDelay);
    },
    close() {
      closed = true;
      clearTimeout(timer);
      cloud.close();
    },
  };
}
