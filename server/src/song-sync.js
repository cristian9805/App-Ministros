import { randomUUID } from 'node:crypto';
import { setlistLimit } from './repertoire-store.js';

const titleLimit = 120;
const setlistId = 'servicio';
const todayId = 'hoy';
export const copySuffix = ' (otra versión)';
// Añade la marca de copia sin superar el largo máximo de un título.
export const copyTitle = (title) => title.slice(0, titleLimit - copySuffix.length) + copySuffix;

// Canciones, lista del servicio y repertorio de hoy en Firestore. cloud-sync.js explica el contrato de cada colección.
export function songCollections({ repertoire, validateSong, isSongInUse, canUseSetlist }) {
  const withoutId = ({ id, ...data }) => ({ id, data });

  const songs = {
    name: 'canciones',
    fields: ['title', 'artist', 'externalUrl', 'tone', 'mode', 'capo', 'source'],
    optional: ['pad'],
    refresh: true,
    list: () => repertoire.all().map(withoutId),
    get(id) {
      const song = repertoire.get(id);
      return song && withoutId(song).data;
    },
    read({ id, data, createdAt }) {
      if (!/^[a-z0-9-]{1,64}$/u.test(id)) throw new Error('El identificador no es válido.');
      const { title, artist = '', externalUrl = '', tone, mode, capo = 0, source, revision } = data;
      // Una PC con una versión anterior guarda la canción sin este campo. Se conserva el pad que ya estaba aquí.
      const pad = data.pad ?? repertoire.get(id)?.pad ?? '';
      // La fecha en que Firestore creó el documento indica cuándo se agregó. No es un campo y no se vuelve a subir.
      const addedAt = Date.parse(createdAt) || Date.now();
      return { ...validateSong({ title, artist, externalUrl, tone, mode, capo, pad, source }), revision, addedAt };
    },
    merge({ local, incoming, linked }) {
      // En la primera conexión, una canción que nunca se editó cede ante la editada.
      if (!linked && incoming.revision === 1 && local.revision > 1) return local;
      // Si se editó en los dos lugares, se conservan ambas versiones.
      if (linked || local.revision > 1 || incoming.revision === 1) {
        repertoire.saveCopy(randomUUID(), { ...local, title: copyTitle(local.title) });
      }
      return incoming;
    },
    write: (id, song) => repertoire.replace(id, song),
    // Una canción en pantalla se elimina cuando deja de proyectarse.
    remove: (id) => !isSongInUse(id) && repertoire.remove(id),
  };

  const setlist = {
    name: 'listas',
    fields: ['songIds'],
    refresh: true,
    list() {
      const today = repertoire.getToday();
      // El repertorio de hoy se sube después del primer cambio.
      return [{ id: setlistId, data: repertoire.getSetlist() }, ...(today.revision > 1 ? [{ id: todayId, data: today }] : [])];
    },
    get: (id) => id === todayId ? repertoire.getToday() : repertoire.getSetlist(),
    read({ id, data: { songIds, revision } }) {
      if (![setlistId, todayId].includes(id) || !Array.isArray(songIds)) throw new Error('No es una lista de canciones.');
      const known = [...new Set(songIds)].filter((songId) => typeof songId === 'string' && repertoire.get(songId));
      return { songIds: known.slice(0, setlistLimit), revision };
    },
    merge({ local, incoming, linked }) {
      // La lista inicial de una instalación cede ante la que ya se organizó. Dos listas editadas se combinan.
      if (!linked && local.revision === 1) return incoming;
      if (!linked && incoming.revision === 1) return local;
      return { songIds: [...new Set([...incoming.songIds, ...local.songIds])].slice(0, setlistLimit) };
    },
    write(id, { songIds }) {
      if (id === todayId) return repertoire.updateToday(songIds, repertoire.getToday().revision);
      // Una canción en pantalla no se retira de la lista.
      return canUseSetlist(songIds) && repertoire.updateSetlist(songIds, repertoire.getSetlist().revision);
    },
  };

  return [songs, setlist];
}
