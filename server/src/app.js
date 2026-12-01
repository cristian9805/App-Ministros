import { createServer } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { createAuthStore } from './auth-store.js';
import { calendarCoverLimit, createCalendarStore } from './calendar-store.js';
import { createChatStore } from './chat-store.js';
import { alignedHeader, arrangeSong, isTone, parseAlignedChart, parseChart, tones } from './chords.js';
import { openDatabase } from './database.js';
import { leader, musicians } from './demo.js';
import { createRepertoireStore, setlistLimit } from './repertoire-store.js';
import { createServiceStore } from './service-store.js';
import { isSameOrigin, readSessionToken, sessionCookie } from './session-http.js';
import { importLimit, readSongDocument, sourceLimit, sourceLimitLabel, supportsSongDocument } from './song-import.js';

// Allow for JSON escaping of each UTF-16 unit plus the song metadata.
const songRequestLimit = sourceLimit * 6 + 4096;
const encodedCoverLimit = Math.ceil(calendarCoverLimit / 3) * 4;
const reminderOptions = [15, 30, 60, 1440];
const pngHeader = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sendJson(response, status, value) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(value));
}

async function readBody(request, maxBytes) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size <= maxBytes) chunks.push(chunk);
  }
  if (size > maxBytes) throw new RequestError(413, 'La solicitud es demasiado grande.');
  return Buffer.concat(chunks);
}

async function readJson(request, maxBytes = 4096) {
  if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] ?? '')) {
    throw new RequestError(415, 'La solicitud debe ser JSON.');
  }
  const data = await readBody(request, maxBytes);
  try {
    const body = JSON.parse(data.toString('utf8'));
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body;
  } catch {
    throw new RequestError(400, 'La solicitud debe contener un objeto JSON válido.');
  }
}

function validateCapo(capo) {
  if (!Number.isInteger(capo) || capo < 0 || capo > 12) {
    throw new RequestError(422, 'Elige un traste entre 1 y 12 o selecciona Sin capo.');
  }
}

function validateCalendarEvent({ name, location, date, time, participantIds, reminderMinutes, cover: photo }, invitedIds) {
  const validText = (value, limit) => typeof value === 'string' && value.trim() &&
    value.length <= limit && !/[\r\n]/u.test(value);
  if (!validText(name, 120) || !validText(location, 180)) {
    throw new RequestError(422, 'Ingresa un nombre y una ubicación para el evento.');
  }
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(date) ||
      typeof time !== 'string' || !/^\d{2}:\d{2}$/u.test(time)) {
    throw new RequestError(422, 'Selecciona una fecha y una hora válidas.');
  }
  // El calendario del equipo usa la hora de Costa Rica.
  const local = date + 'T' + time;
  const startsAt = Date.parse(local + ':00-06:00');
  if (!Number.isFinite(startsAt) || new Date(startsAt - 21_600_000).toISOString().slice(0, 16) !== local) {
    throw new RequestError(422, 'Selecciona una fecha y una hora válidas.');
  }
  if (!Array.isArray(participantIds) || participantIds.length > invitedIds.size ||
      !participantIds.every((id) => invitedIds.has(id))) {
    throw new RequestError(422, 'Selecciona participantes del equipo.');
  }
  if (!Array.isArray(reminderMinutes) || reminderMinutes.length > reminderOptions.length ||
      !reminderMinutes.every((minutes) => reminderOptions.includes(minutes))) {
    throw new RequestError(422, 'Selecciona los plazos de recordatorio disponibles.');
  }
  const event = {
    name: name.trim(), location: location.trim(), startsAt,
    participantIds: [...new Set(participantIds)],
    reminderMinutes: [...new Set(reminderMinutes)].sort((a, b) => a - b),
    cover: null, coverType: null,
  };
  if (photo === undefined) return event;
  if (typeof photo !== 'string' || photo.length > encodedCoverLimit || !/^[A-Za-z0-9+/]+={0,2}$/u.test(photo)) {
    throw new RequestError(422, 'La portada optimizada debe pesar hasta 32 KB. Vuelve a seleccionar la foto.');
  }
  const cover = Buffer.from(photo, 'base64');
  let coverType;
  if (cover.subarray(0, 8).equals(pngHeader)) coverType = 'image/png';
  else if (cover[0] === 255 && cover[1] === 216 && cover[2] === 255) coverType = 'image/jpeg';
  else if (cover.toString('ascii', 0, 4) === 'RIFF' && cover.toString('ascii', 8, 12) === 'WEBP') coverType = 'image/webp';
  if (!coverType || cover.length > calendarCoverLimit || cover.toString('base64') !== photo) {
    throw new RequestError(422, 'La portada optimizada debe ser una imagen válida de hasta 32 KB.');
  }
  return { ...event, cover, coverType };
}

function validateSong(data) {
  const { title, artist, tone, mode, capo, source } = data;
  if (capo !== undefined) validateCapo(capo);
  if (artist !== undefined && (typeof artist !== 'string' || artist.length > 120 || /[\r\n]/u.test(artist))) {
    throw new RequestError(422, 'El artista o agrupación admite hasta 120 caracteres en una línea.');
  }
  const aligned = typeof source === 'string' && source.startsWith(alignedHeader);
  if (typeof title !== 'string' || !title.trim() || title.length > 120 || /[\r\n]/u.test(title) ||
      !isTone(tone) || !['major', 'minor'].includes(mode) || typeof source !== 'string' ||
      source.length > sourceLimit + (aligned ? alignedHeader.length : 0)) {
    throw new RequestError(422, `Revisa el título, el tono original y la letra (hasta ${sourceLimitLabel} caracteres).`);
  }
  try {
    const hasContent = aligned
      ? parseAlignedChart(source).some(({ text, notes }) => text.trim() || notes.length)
      : parseChart(source).length;
    if (!hasContent) throw new Error('Escribe la letra o agrega al menos un acorde.');
  } catch (error) {
    throw new RequestError(422, error.message);
  }
  return { title: title.trim(), artist: artist?.trim(), tone, mode, capo, source, revision: data.revision };
}

// Recibe una ruta de SQLite para poder ejecutar las pruebas con una base aislada.
export function createApp({ database, secureCookies = false, publicOrigin, serveFrontend } = {}) {
  const db = openDatabase(database);
  const store = createServiceStore(db);
  const repertoire = createRepertoireStore(db);
  const auth = createAuthStore(db);
  const calendar = createCalendarStore(db);
  const chat = createChatStore(db);
  const connections = new Map();
  const imports = new Map();
  let pendingImports = 0;
  const invitedIds = new Set(musicians.map(({ id }) => id));
  let loginWindowStart = 0;
  let failedLogins = 0;
  let pendingLogins = 0;
  let projectedChart;

  function canJoinService(service, userId) {
    return invitedIds.has(userId) && (!service?.event || service.event.participantIds.includes(userId));
  }

  function canUseChat(user) {
    return user && (user.role === 'coordinator' || invitedIds.has(user.id));
  }

  function notifyChat() {
    // El aviso viaja por el canal existente. El historial se consulta solo dentro de Chat.
    for (const [response, token] of connections) {
      if (canUseChat(auth.getSession(token))) sendToConnection(response, 'event: chat\ndata: 1\n\n');
    }
  }

  function setlistScope(service) {
    return service?.event ? service.id : undefined;
  }

  // El coordinador recibe la asistencia general. El músico ve su ingreso y, al unirse, la canción activa.
  function snapshot() {
    const service = store.getActive();
    const song = service?.songId ? repertoire.get(service.songId) : null;
    if (!song) {
      projectedChart = undefined;
      return { service, song: null };
    }
    // La proyección combina la canción guardada con los ajustes de esta selección del servicio.
    const tone = store.getTone(service.id) ?? song.tone;
    const capo = store.getCapo(service.id) ?? song.capo;
    if (projectedChart?.id !== song.id || projectedChart.revision !== song.revision ||
        projectedChart.tone !== tone || projectedChart.capo !== capo) {
      projectedChart = { id: song.id, revision: song.revision, tone, capo, value: arrangeSong(song, tone, capo) };
    }
    return { service, song: projectedChart.value };
  }

  function stateEvent({ service: active, song }, user, catalog) {
    let service = null;
    if (active && user.role === 'coordinator') {
      service = { ...active, joinedIds: active.joinedIds.filter((id) => invitedIds.has(id)), song };
    } else if (active && canJoinService(active, user.id)) {
      const joined = active.joinedIds.includes(user.id);
      service = { id: active.id, joined, songId: joined ? active.songId : null, song: joined ? song : null };
    }
    const state = catalog ? { service, ...catalog } : { service };
    return `data: ${JSON.stringify(state)}\n\n`;
  }

  // Si la salida se satura, se cierra el canal. Al reconectar, el cliente recupera el estado actual.
  function sendToConnection(response, message) {
    if (response.writableNeedDrain) response.destroy();
    else response.write(message);
  }

  function publish(heartbeat = false) {
    let state;
    let catalog;
    let manual;
    for (const [response, token] of connections) {
      // La sesión puede caducar mientras el teléfono mantiene abierto el canal.
      const user = auth.getSession(token);
      if (!user) {
        connections.delete(response);
        response.end();
      }
      else if (heartbeat) sendToConnection(response, ': conexión activa\n\n');
      else {
        state ??= snapshot();
        const visible = user.role === 'coordinator' || canJoinService(state.service, user.id)
          ? (catalog ??= sharedCatalog(state.service))[user.role]
          : invitedIds.has(user.id) ? (manual ??= sharedCatalog()).musician : undefined;
        sendToConnection(response, stateEvent(state, user, visible));
      }
    }
  }

  function subscribe(response, user, token) {
    response.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no',
    });
    response.on('close', () => connections.delete(response));
    connections.set(response, token);
    // Quien abre la app tarde o se reconecta recibe el estado sin esperar otra orden.
    const state = snapshot();
    const catalog = user.role === 'coordinator' ? coordinatorCatalog(state.service)
      : invitedIds.has(user.id) ? sharedCatalog(canJoinService(state.service, user.id) ? state.service : null).musician : undefined;
    sendToConnection(response, `retry: 1000\n${stateEvent(state, user, catalog)}`);
  }

  function coordinatorCatalog(service) {
    return { repertoire: repertoire.list(), setlist: repertoire.getSetlist(setlistScope(service)) };
  }

  function sharedCatalog(service) {
    const coordinator = coordinatorCatalog(service);
    const songIds = new Set(coordinator.setlist.songIds);
    const musician = { setlist: coordinator.setlist, repertoire: coordinator.repertoire.filter((song) => songIds.has(song.id)) };
    return { coordinator, musician };
  }

  async function login(request, response, previousToken) {
    const { username, password } = await readJson(request);
    if (typeof username !== 'string' || !/^[a-z0-9]{1,32}$/i.test(username.trim()) ||
        typeof password !== 'string' || password.length < 1 || password.length > 128) {
      throw new RequestError(400, 'Ingresa un usuario y una contraseña válidos.');
    }

    const now = Date.now();
    if (now - loginWindowStart >= 60_000) {
      loginWindowStart = now;
      failedLogins = 0;
    }
    if (failedLogins >= 20 || pendingLogins >= 2) {
      throw new RequestError(429, 'Hay demasiados intentos. Inténtalo en un momento.');
    }

    pendingLogins++;
    try {
      const user = await auth.authenticate(username.trim().toLowerCase(), password);
      if (!user) {
        failedLogins++;
        throw new RequestError(401, 'Usuario o contraseña incorrectos.');
      }

      const token = auth.createSession(user.id);
      // Un nuevo inicio de sesión sustituye la sesión de este navegador.
      endSession(previousToken);
      response.setHeader('Set-Cookie', sessionCookie(token, secureCookies));
      sendJson(response, 200, bootstrap(user));
    } finally {
      pendingLogins--;
    }
  }

  function endSession(token) {
    if (!token) return;
    auth.closeSession(token);
    for (const [id, draft] of imports) {
      if (draft.token === token) imports.delete(id);
    }
    for (const [response, sessionToken] of connections) {
      if (sessionToken === token) {
        connections.delete(response);
        response.end();
      }
    }
  }

  function bootstrap(user) {
    const isCoordinator = user.role === 'coordinator';
    const invited = !isCoordinator && invitedIds.has(user.id);
    return { user, invited, leader, musicians: isCoordinator ? musicians : [], tones: isCoordinator ? tones : [] };
  }

  function validateSongIds(songIds) {
    if (!Array.isArray(songIds) || songIds.length > setlistLimit || new Set(songIds).size !== songIds.length ||
        !songIds.every((id) => typeof id === 'string' && repertoire.get(id))) {
      throw new RequestError(422, 'La lista admite hasta 50 canciones del repertorio, sin repetir.');
    }
  }

  async function writeRepertoire(request, token, route, id) {
    const body = await readJson(request, songRequestLimit);
    if (!auth.getSession(token)) throw new RequestError(401, 'Inicia sesión para continuar.');
    if (route === 'preview') return arrangeSong(validateSong(body));
    if (route === 'setlist') {
      const { songIds, revision } = body;
      validateSongIds(songIds);
      const active = store.getActive();
      const scope = setlistScope(active);
      if (active?.songId && !songIds.includes(active.songId)) {
        throw new RequestError(409, 'Cambia de canción o finaliza el servicio antes de quitar la que está en pantalla.');
      }
      if (body.serviceId !== scope || !Number.isSafeInteger(revision) || !repertoire.updateSetlist(songIds, revision, scope)) {
        throw new RequestError(409, 'La lista cambió en otro dispositivo. Revisa el orden y vuelve a intentarlo.');
      }
    } else {
      const song = validateSong(body);
      if (!Number.isSafeInteger(song.revision) || !repertoire.update(id, song)) {
        throw new RequestError(409, 'La canción cambió. Vuelve a abrirla antes de guardar.');
      }
    }
    publish();
    return null;
  }

  async function importDocument(request, token, format) {
    if (!supportsSongDocument(format)) {
      throw new RequestError(415, 'Selecciona un archivo Word (.docx), PDF, PNG o JPG.');
    }
    if (request.headers['content-type'] !== 'application/octet-stream') {
      throw new RequestError(415, 'Envía el archivo binario para importarlo.');
    }
    if (Number(request.headers['content-length']) > importLimit) throw new RequestError(413, 'El archivo supera 10 MB.');
    if (pendingImports >= 2) throw new RequestError(429, 'Hay otras importaciones en curso. Inténtalo en un momento.');
    pendingImports++;
    const serviceId = setlistScope(store.getActive());
    try {
      const file = await readBody(request, importLimit);
      let draft;
      try {
        draft = await readSongDocument(file, format);
      } catch (error) {
        throw new RequestError(422, error.message);
      }
      if (!auth.getSession(token)) throw new RequestError(401, 'Inicia sesión para continuar.');
      const now = Date.now();
      for (const [id, previous] of imports) {
        if (previous.expiresAt <= now) imports.delete(id);
      }
      if (imports.size >= 32) imports.delete(imports.keys().next().value);
      const importId = randomUUID();
      imports.set(importId, { token, serviceId, expiresAt: now + 30 * 60_000 });
      return { ...draft, importId };
    } finally {
      pendingImports--;
    }
  }

  async function saveImport(request, token, id) {
    const song = validateSong(await readJson(request, songRequestLimit));
    if (!auth.getSession(token)) throw new RequestError(401, 'Inicia sesión para continuar.');
    const draft = imports.get(id);
    if (!draft || draft.token !== token || draft.expiresAt <= Date.now()) {
      throw new RequestError(409, 'La importación venció. Selecciona el archivo otra vez.');
    }
    const active = store.getActive();
    const scope = setlistScope(active);
    if (draft.serviceId !== scope) throw new RequestError(409, 'La lista del servicio cambió. Vuelve a seleccionar el archivo.');
    const result = repertoire.importSong(id, song, scope);
    if (result === 'full') throw new RequestError(409, 'La lista está llena. Quita una canción antes de guardar la importación.');
    if (result === 'imported') publish();
    return { id, ...coordinatorCatalog(active) };
  }

  async function handleAction(request, action, user, token) {
    if (action === 'join' ? user.role !== 'musician' || !invitedIds.has(user.id) : user.role !== 'coordinator') {
      throw new RequestError(403, 'Tu cuenta no tiene permiso para realizar esta acción.');
    }

    const body = await readJson(request);
    // Leer el cuerpo es asíncrono. Se comprueba que la sesión siga activa antes de escribir.
    if (!auth.getSession(token)) throw new RequestError(401, 'Inicia sesión para continuar.');
    const active = store.getActive();

    // Las solicitudes repetidas de inicio son válidas y conservan el servicio activo.
    if (action === 'start') {
      if (body.eventId === undefined) {
        if (!active && store.start()) publish();
        return;
      }
      if (typeof body.eventId !== 'string' || !/^[a-f0-9-]{36}$/u.test(body.eventId)) {
        throw new RequestError(422, 'Selecciona un evento válido.');
      }
      if (active?.event?.id === body.eventId) return;
      if (active) throw new RequestError(409, 'Finaliza el servicio activo antes de iniciar otro evento.');
      // Guarda el evento y la copia de su lista juntos. Los cambios en vivo quedan en esa copia.
      db.exec('BEGIN IMMEDIATE');
      try {
        const event = calendar.getSetlist(body.eventId, null);
        if (!event) throw new RequestError(404, 'No se encontró el evento.');
        if (body.setlistRevision !== undefined && body.setlistRevision !== event.revision) {
          throw new RequestError(409, 'La lista del evento cambió. Vuelve a abrirla antes de iniciar.');
        }
        if (!event.songIds.length) throw new RequestError(422, 'Guarda al menos una canción para iniciar el evento.');
        if (!store.start({ id: body.eventId, name: event.name, participantIds: event.participantIds })) {
          throw new RequestError(409, 'Ya hay un servicio activo.');
        }
        repertoire.createEventSetlist(store.getActive().id, event.songIds);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      publish();
      return;
    }

    // Una orden de una pestaña desactualizada no puede modificar el servicio siguiente.
    if (!active || active.id !== body.serviceId) {
      throw new RequestError(409, 'Este servicio ya no está activo.');
    }

    if (action === 'join') {
      if (!canJoinService(active, user.id)) throw new RequestError(403, 'Tu cuenta no está convocada a este evento.');
      // El ID del músico sale de la sesión, aunque el cliente envíe otro ID en la solicitud.
      if (store.join(active.id, user.id)) publish();
      return;
    }

    if (action === 'song') {
      if (!repertoire.getSetlist(setlistScope(active)).songIds.includes(body.songId)) {
        throw new RequestError(422, 'Agrega la canción a la lista del servicio antes de proyectarla.');
      }
      if (active.songId === body.songId) return;
      store.selectSong(active.id, body.songId);
    } else if (action === 'tone' || action === 'capo') {
      if (!active.songId || active.songId !== body.songId) {
        throw new RequestError(409, 'La canción en pantalla cambió.');
      }
      const song = repertoire.get(active.songId);
      if (action === 'capo') {
        validateCapo(body.capo);
        if (store.setCapo(active.id, body.capo === song.capo ? null : body.capo)) publish();
        return;
      }
      if (!isTone(body.tone)) throw new RequestError(422, 'Elige un tono válido.');
      store.setTone(active.id, body.tone === song.tone ? null : body.tone);
    } else {
      store.end(active.id);
    }

    publish();
  }

  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://localhost');
      const path = url.pathname;
      const { method } = request;
      if (method === 'GET' && path === '/api/health') return sendJson(response, 200, { ok: true });
      if (serveFrontend && await serveFrontend(method, path, response)) return;
      if (method === 'POST' && !isSameOrigin(request, secureCookies, publicOrigin)) {
        throw new RequestError(403, 'La solicitud debe venir de la aplicación.');
      }

      const token = readSessionToken(request);
      if (method === 'POST' && path === '/api/login') return await login(request, response, token);
      if (method === 'POST' && path === '/api/logout') {
        endSession(token);
        response.writeHead(204, { 'Set-Cookie': sessionCookie(null, secureCookies), 'Cache-Control': 'no-store' }).end();
        return;
      }

      if (path === '/api/chat' && (method === 'GET' || method === 'POST')) {
        const user = auth.getSession(token);
        if (!user) throw new RequestError(401, 'Inicia sesión para continuar.');
        if (!canUseChat(user)) throw new RequestError(403, 'El chat es para el equipo convocado.');
        if (method === 'GET') {
          const before = url.searchParams.get('before') ?? undefined;
          const after = url.searchParams.get('after') ?? undefined;
          if ((before !== undefined && after !== undefined) || [before, after].some((cursor) =>
            cursor !== undefined && (!/^\d+$/u.test(cursor) || !Number.isSafeInteger(Number(cursor))))) {
            throw new RequestError(422, 'No se pudo ubicar esa parte del historial.');
          }
          return sendJson(response, 200, chat.list({
            before: before === undefined ? undefined : Number(before),
            after: after === undefined ? undefined : Number(after),
          }));
        }
        const { text, clientId } = await readJson(request, 16 * 1024);
        const author = auth.getSession(token);
        if (!author) throw new RequestError(401, 'Inicia sesión para continuar.');
        if (!canUseChat(author)) throw new RequestError(403, 'El chat es para el equipo convocado.');
        if (typeof text !== 'string' || !text.trim() || text.length > 2000 ||
            typeof clientId !== 'string' || !/^[a-f0-9]{32}$/u.test(clientId)) {
          throw new RequestError(422, 'Escribe un mensaje de hasta 2 000 caracteres.');
        }
        const { message, created } = chat.send(author, clientId, text.trim());
        if (created) notifyChat();
        return sendJson(response, created ? 201 : 200, message);
      }

      const isBootstrap = method === 'GET' && path === '/api/session';
      const isEvents = method === 'GET' && path === '/api/events';
      const eventSongsRoute = /^\/api\/calendar\/([a-f0-9-]{36})\/(setlist|songs\/([a-z0-9-]{1,64}))$/u.exec(path);
      if (eventSongsRoute && (method === 'GET' || method === 'POST' && eventSongsRoute[2] === 'setlist')) {
        const user = auth.getSession(token);
        if (!user) throw new RequestError(401, 'Inicia sesión para continuar.');
        const coordinator = user.role === 'coordinator';
        const [, eventId, , songId] = eventSongsRoute;
        if (method === 'POST') {
          if (!coordinator) throw new RequestError(403, 'Solo el coordinador puede preparar la lista del evento.');
          const { songIds, revision } = await readJson(request, songRequestLimit);
          if (!auth.getSession(token)) throw new RequestError(401, 'Inicia sesión para continuar.');
          if (!calendar.getSetlist(eventId, null)) throw new RequestError(404, 'No se encontró el evento.');
          validateSongIds(songIds);
          if (!Number.isSafeInteger(revision) || !calendar.updateSetlist(eventId, songIds, revision)) {
            throw new RequestError(409, 'La lista del evento cambió. Vuelve a abrirla antes de guardar.');
          }
        }
        const event = calendar.getSetlist(eventId, coordinator ? null : user.id);
        if (!event) throw new RequestError(404, 'No se encontró el evento.');
        if (songId) {
          const song = event.songIds.includes(songId) ? repertoire.get(songId) : null;
          if (!song) throw new RequestError(404, 'La canción no está en la lista del evento.');
          return sendJson(response, 200, arrangeSong(song));
        }
        const selected = new Set(event.songIds);
        const songs = repertoire.list();
        return sendJson(response, 200, { songIds: event.songIds, revision: event.revision,
          repertoire: coordinator ? songs : songs.filter((song) => selected.has(song.id)) });
      }
      const coverRoute = /^\/api\/calendar\/([a-f0-9-]{36})\/cover$/u.exec(path);
      const eventWriteRoute = method === 'POST' && /^\/api\/calendar\/([a-f0-9-]{36})(\/delete)?$/u.exec(path);
      if (path === '/api/calendar' || path === '/api/calendar/reminders' || coverRoute || eventWriteRoute) {
        const user = auth.getSession(token);
        if (!user) throw new RequestError(401, 'Inicia sesión para continuar.');
        const coordinator = user.role === 'coordinator';
        const scope = coordinator ? null : user.id;
        if (method === 'GET') {
          if (coverRoute) {
            const file = calendar.cover(coverRoute[1], scope);
            if (!file) throw new RequestError(404, 'No se encontró la portada.');
            const etag = '"' + createHash('sha256').update(file.cover).digest('base64url') + '"';
            const cacheHeaders = { 'Cache-Control': 'private, no-cache', ETag: etag, Vary: 'Cookie' };
            const validators = request.headers['if-none-match']?.split(',') ?? [];
            if (validators.some((value) => ['*', etag].includes(value.trim().replace(/^W\//u, '')))) {
              response.writeHead(304, cacheHeaders);
              return response.end();
            }
            response.writeHead(200, {
              ...cacheHeaders,
              'Content-Type': file.cover_type,
              'Content-Length': file.cover.length,
              'X-Content-Type-Options': 'nosniff',
            });
            return response.end(file.cover);
          }
          if (path === '/api/calendar/reminders') {
            return sendJson(response, 200, calendar.reminders(user.id, Date.now()));
          }
          return sendJson(response, 200, calendar.list(scope));
        }
        if (method === 'POST' && (path === '/api/calendar' || eventWriteRoute)) {
          if (!coordinator) throw new RequestError(403, 'Solo el coordinador puede administrar eventos.');
          const body = await readJson(request, encodedCoverLimit + 4096);
          if (!auth.getSession(token)) throw new RequestError(401, 'Inicia sesión para continuar.');
          if (!eventWriteRoute) return sendJson(response, 201, calendar.create(validateCalendarEvent(body, invitedIds)));
          if (!Number.isSafeInteger(body.revision) || body.revision < 1) {
            throw new RequestError(422, 'Vuelve a abrir el evento antes de modificarlo.');
          }
          const [, eventId, deleteEvent] = eventWriteRoute;
          if (deleteEvent) {
            if (!calendar.remove(eventId, body.revision)) {
              throw new RequestError(409, 'El evento cambió. Vuelve a abrirlo antes de eliminarlo.');
            }
            return response.writeHead(204, { 'Cache-Control': 'no-store' }).end();
          }
          const result = calendar.update(eventId, body.revision, validateCalendarEvent(body, invitedIds));
          if (!result) throw new RequestError(404, 'No se encontró el evento.');
          if (result.conflict) throw new RequestError(409, 'El evento cambió. Vuelve a abrirlo antes de guardar.');
          return sendJson(response, 200, result.event);
        }
      }
      const repertoireRoute = /^\/api\/repertoire\/(setlist|preview|import|imports\/([a-f0-9-]{36})|songs\/([a-z0-9-]{1,64}))$/.exec(path);
      if (repertoireRoute && (method === 'GET' || method === 'POST')) {
        const user = auth.getSession(token);
        if (!user) throw new RequestError(401, 'Inicia sesión para continuar.');
        if (user.role !== 'coordinator') throw new RequestError(403, 'Solo el coordinador administra el repertorio.');
        const [, route, importId, id] = repertoireRoute;
        if (method === 'GET' && id) {
          const song = repertoire.get(id);
          if (!song) throw new RequestError(404, 'No se encontró la canción.');
          return sendJson(response, 200, song);
        }
        if (method === 'POST') {
          if (route === 'import') return sendJson(response, 200, await importDocument(request, token, url.searchParams.get('format')));
          if (importId) return sendJson(response, 200, await saveImport(request, token, importId));
          const result = await writeRepertoire(request, token, route, id);
          if (result) return sendJson(response, 200, result);
          response.writeHead(204, { 'Cache-Control': 'no-store' }).end();
          return;
        }
      }
      const songDetails = method === 'GET' && /^\/api\/service\/songs\/([a-z0-9-]{1,64})$/u.exec(path);
      if (songDetails) {
        const user = auth.getSession(token);
        if (!user) throw new RequestError(401, 'Inicia sesión para continuar.');
        if (user.role !== 'coordinator' && !invitedIds.has(user.id)) throw new RequestError(403, 'Tu cuenta no está convocada.');
        const [, id] = songDetails;
        const active = store.getActive();
        const scope = user.role === 'coordinator' || canJoinService(active, user.id) ? setlistScope(active) : undefined;
        const song = repertoire.getSetlist(scope).songIds.includes(id) ? repertoire.get(id) : null;
        if (!song) throw new RequestError(404, 'La canción no está en la lista del servicio.');
        return sendJson(response, 200, arrangeSong(song));
      }
      const action = /^\/api\/service\/(start|join|song|tone|capo|end)$/.exec(path)?.[1];
      if (isBootstrap || isEvents || (method === 'POST' && action)) {
        const user = auth.getSession(token);
        if (!user) throw new RequestError(401, 'Inicia sesión para continuar.');
        if (isBootstrap) return sendJson(response, 200, bootstrap(user));
        if (isEvents) return subscribe(response, user, token);
        await handleAction(request, action, user, token);
        response.writeHead(204, { 'Cache-Control': 'no-store' }).end();
        return;
      }

      sendJson(response, 404, { error: 'Ruta desconocida' });
    } catch (error) {
      if (error instanceof RequestError) {
        sendJson(response, error.status, { error: error.message });
        return;
      }

      console.error(error);
      if (response.headersSent) response.destroy();
      else sendJson(response, 500, { error: 'No se pudo completar la operación.' });
    }
  });

  // Los comentarios SSE mantienen el canal activo durante las pausas sin actualizar la pantalla.
  const heartbeat = setInterval(() => publish(true), 15_000).unref();
  server.on('close', () => {
    clearInterval(heartbeat);
    db.close();
  });

  return server;
}
