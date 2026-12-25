import { randomUUID } from 'node:crypto';
import { setlistLimit } from './repertoire-store.js';

const titleLimit = 120;
const setlistId = 'servicio';
export const copySuffix = ' (otra versión)';
// Añade la marca de copia sin superar el largo máximo de un título.
export const copyTitle = (title) => title.slice(0, titleLimit - copySuffix.length) + copySuffix;

// Canciones y lista del servicio en Firestore. cloud-sync.js explica el contrato de cada colección.
export function songCollections({ repertoire, validateSong, isSongInUse, canUseSetlist }) {
  const withoutId = ({ id, ...data }) => ({ id, data });

  const songs = {
    name: 'canciones',
    fields: ['title', 'artist', 'externalUrl', 'tone', 'mode', 'capo', 'source'],
    refresh: true,
    list: () => repertoire.all().map(withoutId),
    get(id) {
      const song = repertoire.get(id);
      return song && withoutId(song).data;
    },
    read({ id, data, createdAt }) {
      if (!/^[a-z0-9-]{1,64}$/u.test(id)) throw new Error('El identificador no es válido.');
      const { title, artist = '', externalUrl = '', tone, mode, capo = 0, source, revision } = data;
      // La fecha en que Firestore creó el documento indica cuándo se agregó. No es un campo y no se vuelve a subir.
      const addedAt = Date.parse(createdAt) || Date.now();
      return { ...validateSong({ title, artist, externalUrl, tone, mode, capo, source }), revision, addedAt };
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
    list: () => [{ id: setlistId, data: repertoire.getSetlist() }],
    get: () => repertoire.getSetlist(),
    read({ id, data: { songIds, revision } }) {
      if (id !== setlistId || !Array.isArray(songIds)) throw new Error('No es una lista de canciones.');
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
      // Una canción en pantalla no se retira de la lista.
      return canUseSetlist(songIds) && repertoire.updateSetlist(songIds, repertoire.getSetlist().revision);
    },
  };

  return [songs, setlist];
}
