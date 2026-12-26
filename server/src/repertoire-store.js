// Canciones guardadas, lista del servicio y repertorio de hoy. Cada lista es una sola fila con los ID en orden.
// El repertorio de hoy solo tiene canciones de la lista del servicio.
// revision aumenta con cada cambio y permite rechazar una edición hecha sobre una versión anterior.

export const setlistLimit = 50;

export function createRepertoireStore(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS repertoire (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      artist TEXT NOT NULL DEFAULT '',
      external_url TEXT NOT NULL DEFAULT '',
      tone TEXT NOT NULL,
      mode TEXT NOT NULL CHECK (mode IN ('major', 'minor')),
      capo INTEGER NOT NULL DEFAULT 0 CHECK (capo BETWEEN 0 AND 12),
      source TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1,
      added_at INTEGER NOT NULL DEFAULT 0,
      pad TEXT NOT NULL DEFAULT ''
    ) STRICT;
    CREATE TABLE IF NOT EXISTS service_setlist (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      song_ids TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1
    ) STRICT;
    CREATE TABLE IF NOT EXISTS today_setlist (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      song_ids TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1
    ) STRICT;
  `);

  // Las migraciones añaden campos sin reemplazar el repertorio que ya está guardado.
  db.exec('BEGIN IMMEDIATE');
  try {
    const columns = db.prepare('PRAGMA table_info(repertoire)').all().map(({ name }) => name);
    if (!columns.includes('artist')) {
      db.exec("ALTER TABLE repertoire ADD COLUMN artist TEXT NOT NULL DEFAULT ''");
    }
    if (!columns.includes('capo')) {
      db.exec('ALTER TABLE repertoire ADD COLUMN capo INTEGER NOT NULL DEFAULT 0 CHECK (capo BETWEEN 0 AND 12)');
    }
    if (!columns.includes('external_url')) {
      db.exec("ALTER TABLE repertoire ADD COLUMN external_url TEXT NOT NULL DEFAULT ''");
    }
    if (!columns.includes('added_at')) {
      // Antes no se guardaba la fecha. El número de fila conserva el orden de llegada y queda antes de cualquier fecha real.
      db.exec('ALTER TABLE repertoire ADD COLUMN added_at INTEGER NOT NULL DEFAULT 0');
      db.exec('UPDATE repertoire SET added_at = rowid');
    }
    // Vacío significa que el pad sale de la hoja o del tono. shared/song-pad.js decide cuál.
    if (!columns.includes('pad')) db.exec("ALTER TABLE repertoire ADD COLUMN pad TEXT NOT NULL DEFAULT ''");
    db.exec("INSERT OR IGNORE INTO service_setlist (id, song_ids) VALUES (1, '[]')");
    db.exec("INSERT OR IGNORE INTO today_setlist (id, song_ids) VALUES (1, '[]')");
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

  const list = db.prepare('SELECT id, title, artist, external_url AS externalUrl, tone, mode, added_at AS addedAt FROM repertoire ORDER BY title COLLATE NOCASE, id');
  const all = db.prepare(`SELECT id, title, artist, external_url AS externalUrl, tone, mode, capo, pad, source, revision
    FROM repertoire ORDER BY id`);
  const find = db.prepare(`SELECT id, title, artist, external_url AS externalUrl, tone, mode, capo, pad, source, revision
    FROM repertoire WHERE id = ?`);
  const insertSong = db.prepare('INSERT INTO repertoire (id, title, artist, external_url, tone, mode, capo, pad, source, added_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const replaceSong = db.prepare(`
    INSERT INTO repertoire (id, title, artist, external_url, tone, mode, capo, pad, source, added_at, revision)
    VALUES (:id, :title, :artist, :externalUrl, :tone, :mode, :capo, :pad, :source, :addedAt, 2)
    ON CONFLICT(id) DO UPDATE SET title = excluded.title, artist = excluded.artist, external_url = excluded.external_url,
      tone = excluded.tone, mode = excluded.mode, capo = excluded.capo, pad = excluded.pad, source = excluded.source, revision = revision + 1
  `);
  const update = db.prepare(`
    UPDATE repertoire SET title = ?, artist = COALESCE(?, artist), external_url = COALESCE(?, external_url), tone = ?, mode = ?, capo = COALESCE(?, capo),
      pad = COALESCE(?, pad), source = ?, revision = revision + 1
    WHERE id = ? AND revision = ?
  `);
  const findSetlist = db.prepare('SELECT song_ids, revision FROM service_setlist WHERE id = 1');
  const updateSetlist = db.prepare(`
    UPDATE service_setlist SET song_ids = ?, revision = revision + 1 WHERE id = 1 AND revision = ?
  `);
  const findToday = db.prepare('SELECT song_ids, revision FROM today_setlist WHERE id = 1');
  const updateToday = db.prepare(`
    UPDATE today_setlist SET song_ids = ?, revision = revision + 1 WHERE id = 1 AND revision = ?
  `);
  const removeSong = db.prepare('DELETE FROM repertoire WHERE id = ?');

  function readList(statement) {
    const { song_ids, revision } = statement.get();
    return { songIds: JSON.parse(song_ids), revision };
  }

  function writeToday(songIds, revision) {
    return updateToday.run(JSON.stringify(songIds), revision).changes > 0;
  }

  // Lo que se quita de la lista del servicio también sale del repertorio de hoy.
  function writeSetlist(songIds, revision) {
    if (!updateSetlist.run(JSON.stringify(songIds), revision).changes) return false;
    const today = readList(findToday);
    const kept = today.songIds.filter((id) => songIds.includes(id));
    if (kept.length < today.songIds.length) writeToday(kept, today.revision);
    return true;
  }

  return {
    list: () => list.all(),
    all: () => all.all(),
    get: (id) => find.get(id),
    // La sincronización guarda la versión de la nube o una copia sin tocar la lista del servicio.
    // addedAt solo se usa si la canción es nueva en esta base.
    replace(id, { title, artist, externalUrl, tone, mode, capo, pad = '', source, addedAt = Date.now() }) {
      replaceSong.run({ id, title, artist, externalUrl, tone, mode, capo, pad, source, addedAt });
    },
    saveCopy(id, { title, artist, externalUrl, tone, mode, capo, pad = '', source, addedAt = Date.now() }) {
      insertSong.run(id, title, artist, externalUrl, tone, mode, capo, pad, source, addedAt);
    },
    importSong(id, { title, artist = '', externalUrl = '', tone, mode, capo = 0, pad = '', source }) {
      // Repertorio y lista se guardan en la misma transacción. El ID evita duplicados si se reintenta.
      db.exec('BEGIN IMMEDIATE');
      try {
        let result = 'exists';
        if (!find.get(id)) {
          const { songIds, revision } = readList(findSetlist);
          if (songIds.length >= setlistLimit) {
            result = 'full';
          } else {
            insertSong.run(id, title, artist, externalUrl, tone, mode, capo, pad, source, Date.now());
            if (!writeSetlist([...songIds, id], revision)) throw new Error('La lista cambió durante la importación.');
            result = 'imported';
          }
        }
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    // Los campos opcionales que no llegan conservan su valor. Devuelve false si la revisión ya cambió.
    update(id, { title, artist = null, externalUrl = null, tone, mode, capo = null, pad = null, source, revision }) {
      return update.run(title, artist, externalUrl, tone, mode, capo, pad, source, id, revision).changes > 0;
    },
    // Elimina la canción y la quita de la lista del servicio. La sincronización lo llama dentro de su transacción.
    remove(id) {
      db.exec('SAVEPOINT remove_song');
      try {
        const removed = removeSong.run(id).changes > 0;
        const { songIds, revision } = readList(findSetlist);
        if (songIds.includes(id)) writeSetlist(songIds.filter((songId) => songId !== id), revision);
        db.exec('RELEASE remove_song');
        return removed;
      } catch (error) {
        db.exec('ROLLBACK TO remove_song; RELEASE remove_song');
        throw error;
      }
    },
    getSetlist: () => readList(findSetlist),
    updateSetlist: writeSetlist,
    getToday: () => readList(findToday),
    updateToday: writeToday,
  };
}
