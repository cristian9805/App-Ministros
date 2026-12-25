import { existsSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { openDatabase } from './database.js';
import { createRepertoireStore } from './repertoire-store.js';

// Canciones de muestra de las primeras versiones. Solo se traen si alguien las editó.
const sampleSongs = new Set(['nuevo-dia', 'en-tu-presencia', 'caminamos-en-tu-luz']);

// Añade las canciones de otra base de Ministros sin traer sus cuentas, mensajes ni eventos.
// Si la lista del servicio está vacía, conserva también el orden de la otra base.
// El archivo se renombra al terminar para que ocurra una sola vez. Devuelve cuántas canciones añadió.
export function transferSongs(db, { filename, repertoire, validateSong, log = console.log }) {
  if (!existsSync(filename)) return 0;
  const source = openDatabase(filename);
  let songs;
  let songIds;
  let addedAt;
  try {
    // Al abrir el repertorio se completan los campos que faltan en una base antigua.
    const other = createRepertoireStore(source);
    songs = other.all();
    addedAt = new Map(other.list().map((song) => [song.id, song.addedAt]));
    songIds = other.getSetlist().songIds;
  } finally {
    source.close();
  }

  const skipped = [];
  let added = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const song of songs) {
      if (repertoire.get(song.id) || (sampleSongs.has(song.id) && song.revision === 1)) continue;
      let valid;
      try {
        valid = validateSong(song);
      } catch {
        skipped.push(song.title);
        continue;
      }
      repertoire.saveCopy(song.id, { ...valid, addedAt: addedAt.get(song.id) });
      added++;
    }
    const setlist = repertoire.getSetlist();
    if (!setlist.songIds.length) {
      const known = songIds.filter((id) => repertoire.get(id));
      if (known.length) repertoire.updateSetlist(known, setlist.revision);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

  const time = new Date().toISOString().replace(/\D/gu, '').slice(0, 14);
  renameSync(filename, join(dirname(filename), `canciones-traidas-${time}.sqlite`));
  log(`Canciones traídas: ${added} de ${songs.length}.${skipped.length ? ` Con datos no válidos: ${skipped.join(', ')}.` : ''}`);
  return added;
}
