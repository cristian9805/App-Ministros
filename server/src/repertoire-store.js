import { songs } from './demo.js';

export const setlistLimit = 50;
const demoTones = { Sol: 'G', Re: 'D', Do: 'C' };

function demoChart(sections) {
  return sections.map(({ name, lines }) => [
    `{${name}}`,
    ...lines.map(({ chords, lyric }) => {
      let source = '';
      let previous = 0;
      for (const chord of chords.matchAll(/\S+/g)) {
        const position = Math.min(chord.index, lyric.length);
        source += lyric.slice(previous, position) + `[${chord[0]}]`;
        previous = position;
      }
      return source + lyric.slice(previous);
    }),
  ].join('\n')).join('\n\n');
}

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
      revision INTEGER NOT NULL DEFAULT 1
    ) STRICT;
    CREATE TABLE IF NOT EXISTS service_setlist (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      song_ids TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1
    ) STRICT;
  `);

  const seedSong = db.prepare('INSERT OR IGNORE INTO repertoire (id, title, tone, mode, source) VALUES (?, ?, ?, ?, ?)');
  const seedSetlist = db.prepare('INSERT OR IGNORE INTO service_setlist (id, song_ids) VALUES (1, ?)');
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
    for (const song of songs) seedSong.run(song.id, song.title, demoTones[song.key], 'major', demoChart(song.sections));
    seedSetlist.run(JSON.stringify(songs.map(({ id }) => id)));
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

  const list = db.prepare('SELECT id, title, artist, external_url AS externalUrl, tone, mode FROM repertoire ORDER BY title COLLATE NOCASE, id');
  const all = db.prepare(`SELECT id, title, artist, external_url AS externalUrl, tone, mode, capo, source, revision
    FROM repertoire ORDER BY id`);
  const find = db.prepare(`SELECT id, title, artist, external_url AS externalUrl, tone, mode, capo, source, revision
    FROM repertoire WHERE id = ?`);
  const insertSong = db.prepare('INSERT INTO repertoire (id, title, artist, external_url, tone, mode, capo, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  const replaceSong = db.prepare(`
    INSERT INTO repertoire (id, title, artist, external_url, tone, mode, capo, source, revision)
    VALUES (:id, :title, :artist, :externalUrl, :tone, :mode, :capo, :source, 2)
    ON CONFLICT(id) DO UPDATE SET title = excluded.title, artist = excluded.artist, external_url = excluded.external_url,
      tone = excluded.tone, mode = excluded.mode, capo = excluded.capo, source = excluded.source, revision = revision + 1
  `);
  const update = db.prepare(`
    UPDATE repertoire SET title = ?, artist = COALESCE(?, artist), external_url = COALESCE(?, external_url), tone = ?, mode = ?, capo = COALESCE(?, capo),
      source = ?, revision = revision + 1
    WHERE id = ? AND revision = ?
  `);
  const findSetlist = db.prepare('SELECT song_ids, revision FROM service_setlist WHERE id = 1');
  const updateSetlist = db.prepare(`
    UPDATE service_setlist SET song_ids = ?, revision = revision + 1 WHERE id = 1 AND revision = ?
  `);
  function writeSetlist(songIds, revision) {
    return updateSetlist.run(JSON.stringify(songIds), revision).changes > 0;
  }

  return {
    list: () => list.all(),
    all: () => all.all(),
    get: (id) => find.get(id),
    // La sincronización guarda la versión de la nube o una copia sin tocar la lista del servicio.
    replace(id, { title, artist, externalUrl, tone, mode, capo, source }) {
      replaceSong.run({ id, title, artist, externalUrl, tone, mode, capo, source });
    },
    saveCopy(id, { title, artist, externalUrl, tone, mode, capo, source }) {
      insertSong.run(id, title, artist, externalUrl, tone, mode, capo, source);
    },
    importSong(id, { title, artist = '', externalUrl = '', tone, mode, capo = 0, source }) {
      // Repertorio y lista se guardan en la misma transacción. El ID evita duplicados si se reintenta.
      db.exec('BEGIN IMMEDIATE');
      try {
        let result = 'exists';
        if (!find.get(id)) {
          const { song_ids, revision } = findSetlist.get();
          const songIds = JSON.parse(song_ids);
          if (songIds.length >= setlistLimit) {
            result = 'full';
          } else {
            insertSong.run(id, title, artist, externalUrl, tone, mode, capo, source);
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
    update(id, { title, artist = null, externalUrl = null, tone, mode, capo = null, source, revision }) {
      return update.run(title, artist, externalUrl, tone, mode, capo, source, id, revision).changes > 0;
    },
    getSetlist() {
      const row = findSetlist.get();
      return { songIds: JSON.parse(row.song_ids), revision: row.revision };
    },
    updateSetlist: writeSetlist,
  };
}
