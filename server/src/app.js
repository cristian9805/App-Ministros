// API HTTP de Ministros: valida las solicitudes, comprueba los permisos y avisa de los cambios a los dispositivos.
// Los datos se guardan en los módulos *-store.js. Las rutas y los avisos están descritos en server/README.md.

import { createServer } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { musicalPositions } from '../../shared/musical-positions.js';
import { createAuthStore, firstName, isProtected, loginKey } from './auth-store.js';
import { calendarCoverLimit, createCalendarStore } from './calendar-store.js';
import { createChatStore } from './chat-store.js';
import { createCloudSync } from './cloud-sync.js';
import { createChatPush, validPushSubscription } from './chat-push.js';
import { alignedHeader, arrangeSong, editableChordRows, isTone, parseAlignedChart, parseChart, rescanSongSource, tones, transposeTone } from './chords.js';
import { backupDatabase, clearDatabase, openDatabase } from './database.js';
import { musicians } from './demo.js';
import { createLoginLimiter } from './login-limiter.js';
import { createRepertoireStore, setlistLimit } from './repertoire-store.js';
import { transferSongs } from './song-transfer.js';
import { createServiceStore } from './service-store.js';
import { clientAddress, isSameOrigin, readSessionToken, sessionCookie } from './session-http.js';
import { importLimit, readSongDocument, sourceLimit, sourceLimitLabel, supportsSongDocument } from './song-import.js';
import { songCollections } from './song-sync.js';
import { teamCollections } from './team-sync.js';
import { dayMinutes, isChatLifetime } from '../../shared/chat-lifetime.js';
import { maxCountdownSeconds, minCountdownSeconds } from '../../shared/projection-countdown.js';
import { readSongHighlight } from '../../shared/song-highlight.js';
import { songPad } from '../../shared/song-pad.js';

// JSON puede ocupar hasta seis bytes por cada carácter de la letra. Se suma un margen para los demás datos.
const songRequestLimit = sourceLimit * 6 + 4096;
const encodedCoverLimit = Math.ceil(calendarCoverLimit / 3) * 4;
const calendarCoverLimitLabel = `${calendarCoverLimit / 1024} KiB`;
const profilePhotoLimit = 32 * 1024;
const encodedProfilePhotoLimit = Math.ceil(profilePhotoLimit / 3) * 4;
const reminderOptions = [15, 30, 60, 1440];
const pngHeader = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const songLinkHosts = new Set([
  'open.spotify.com', 'spotify.link', 'youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be',
]);

// Error previsto: su mensaje se muestra a la persona. Cualquier otro se registra y responde con un texto general.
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

// El navegador conserva la imagen, pero consulta en cada uso si cambió y si la sesión sigue activa.
function sendPrivateImage(request, response, image, type) {
  const etag = '"' + createHash('sha256').update(image).digest('base64url') + '"';
  const cacheHeaders = { 'Cache-Control': 'private, no-cache', ETag: etag, Vary: 'Cookie' };
  const validators = request.headers['if-none-match']?.split(',') ?? [];
  if (validators.some((value) => ['*', etag].includes(value.trim().replace(/^W\//u, '')))) {
    return response.writeHead(304, cacheHeaders).end();
  }
  return response.writeHead(200, {
    ...cacheHeaders,
    'Content-Type': type,
    'Content-Length': image.length,
    'X-Content-Type-Options': 'nosniff',
  }).end(image);
}

// Termina de leer una solicitud demasiado grande, sin guardarla, para poder responder con el motivo.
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

// Sin el campo devuelve undefined y se conserva el enlace guardado. Un texto vacío lo elimina.
function validateSongLink(value) {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.length > 2048) {
    throw new RequestError(422, 'El enlace debe ser una URL de Spotify o YouTube de hasta 2048 caracteres.');
  }
  const text = value.trim();
  if (!text) return '';
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new RequestError(422, 'Pega un enlace HTTPS válido de Spotify o YouTube.');
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !songLinkHosts.has(url.hostname.toLowerCase())) {
    throw new RequestError(422, 'Solo se admiten enlaces HTTPS de Spotify o YouTube.');
  }
  return url.href;
}

// El cliente envía un JPEG ya reducido. Null elimina la foto.
function decodeProfilePhoto(photo) {
  if (photo === null) return null;
  if (typeof photo === 'string' && photo.length <= encodedProfilePhotoLimit) {
    const image = Buffer.from(photo, 'base64');
    if (image.length > 5 && image.length <= profilePhotoLimit && image.toString('base64') === photo &&
        image[0] === 255 && image[1] === 216 && image[2] === 255 &&
        image.at(-2) === 255 && image.at(-1) === 217) return image;
  }
  throw new RequestError(422, 'Selecciona una foto de perfil válida de hasta 32 KB una vez optimizada.');
}

// Devuelve el evento listo para guardar. Sin una portada nueva, cover queda en null y se conserva la anterior.
function validateCalendarEvent({ name, location, date, time, reminderMinutes, cover: photo }) {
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
  if (!Array.isArray(reminderMinutes) || reminderMinutes.length > reminderOptions.length ||
      !reminderMinutes.every((minutes) => reminderOptions.includes(minutes))) {
    throw new RequestError(422, 'Selecciona los plazos de recordatorio disponibles.');
  }
  const event = {
    name: name.trim(), location: location.trim(), startsAt,
    reminderMinutes: [...new Set(reminderMinutes)].sort((a, b) => a - b),
    cover: null, coverType: null,
  };
  if (photo === undefined) return event;
  if (typeof photo !== 'string' || photo.length > encodedCoverLimit || !/^[A-Za-z0-9+/]+={0,2}$/u.test(photo)) {
    throw new RequestError(422, `La portada optimizada debe pesar hasta ${calendarCoverLimitLabel}. Vuelve a seleccionar la foto.`);
  }
  const cover = Buffer.from(photo, 'base64');
  let coverType;
  if (cover.subarray(0, 8).equals(pngHeader)) coverType = 'image/png';
  else if (cover[0] === 255 && cover[1] === 216 && cover[2] === 255) coverType = 'image/jpeg';
  else if (cover.toString('ascii', 0, 4) === 'RIFF' && cover.toString('ascii', 8, 12) === 'WEBP') coverType = 'image/webp';
  if (!coverType || cover.length > calendarCoverLimit || cover.toString('base64') !== photo) {
    throw new RequestError(422, `La portada optimizada debe ser una imagen válida de hasta ${calendarCoverLimitLabel}.`);
  }
  return { ...event, cover, coverType };
}

// Revisa una canción antes de verla, guardarla o sincronizarla. rescan vuelve a buscar los acordes y unifica los nombres de sección
// y preserveInline deja entre corchetes los que ya estaban así.
function validateSong(data, { rescan = false, preserveInline = false } = {}) {
  const { title, artist, tone, mode, capo, pad, source: draft } = data ?? {};
  const externalUrl = validateSongLink(data?.externalUrl);
  if (capo !== undefined) validateCapo(capo);
  // Vacío deja que el pad salga de la hoja o del tono.
  if (pad !== undefined && pad !== '' && !isTone(pad)) throw new RequestError(422, 'Elige una nota válida para el pad de fondo.');
  if (artist !== undefined && (typeof artist !== 'string' || artist.length > 120 || /[\r\n]/u.test(artist))) {
    throw new RequestError(422, 'El artista o agrupación admite hasta 120 caracteres en una línea.');
  }
  const aligned = typeof draft === 'string' && draft.startsWith(alignedHeader);
  if (typeof title !== 'string' || !title.trim() || title.length > 120 || /[\r\n]/u.test(title) ||
      !isTone(tone) || !['major', 'minor'].includes(mode) || typeof draft !== 'string' ||
      draft.length > sourceLimit + (aligned ? alignedHeader.length : 0)) {
    throw new RequestError(422, `Revisa el título, el tono original y la letra (hasta ${sourceLimitLabel} caracteres).`);
  }
  try {
    const source = rescan ? rescanSongSource(draft, { preserveInline }) : draft;
    const normalizedAligned = source.startsWith(alignedHeader);
    if (source.length > sourceLimit + (normalizedAligned ? alignedHeader.length : 0)) {
      throw new Error(`La letra y los acordes admiten hasta ${sourceLimitLabel} caracteres.`);
    }
    const hasContent = normalizedAligned
      ? parseAlignedChart(source).some(({ text, notes }) => text.trim() || notes.length)
      : parseChart(source).length;
    if (!hasContent) throw new Error('Escribe la letra o agrega al menos un acorde.');
    return { title: title.trim(), artist: artist?.trim(), externalUrl, tone, mode, capo, pad, source, revision: data.revision };
  } catch (error) {
    throw new RequestError(422, error.message);
  }
}

// Crea el servidor sin ponerlo a escuchar. Las pruebas pasan su propia base y un envío de notificaciones simulado.
// cloud activa Firebase, serveFrontend entrega la app compilada y songsFile es una base de la que se traen canciones.
export function createApp({ database, secureCookies = false, publicOrigin, serveFrontend, deliverChatPush, cloud, resetRequest, songsFile, reportProblem } = {}) {
  const db = openDatabase(database);
  const store = createServiceStore(db);
  const repertoire = createRepertoireStore(db);
  const auth = createAuthStore(db);
  const calendar = createCalendarStore(db);
  const chat = createChatStore(db);
  const chatPush = createChatPush(db, deliverChatPush);
  // Cada canal de eventos abierto y el token de su sesión.
  const connections = new Map();
  let pendingImports = 0;
  const pilotMusicianIds = new Set(musicians.map(({ id }) => id));
  const loginLimiter = createLoginLimiter();
  let pendingRegistrations = 0;
  // La canción proyectada ya transpuesta. Se reutiliza mientras no cambien el tono, el capo ni su contenido.
  let projectedChart;
  // Parte que señaló el coordinador. Se pierde al reiniciar el servidor.
  let currentPart;
  let countdownTimer;
  let chatCleanupTimer;
  // Sin una llave de Firebase, los datos se guardan solo en SQLite.
  const cloudSync = cloud && createCloudSync(db, {
    cloud,
    collections: [
      ...teamCollections(db),
      ...songCollections({
        repertoire,
        validateSong,
        isSongInUse,
        canUseSetlist(songIds) {
          const active = store.getActive();
          return [active?.songId, active?.countdown?.songId].every((id) => !id || songIds.includes(id));
        },
      }),
    ],
    storage: {
      hasData: () => auth.hasAccounts() || repertoire.list().length > 0,
      backup: (prepare) => backupDatabase(db, database, prepare),
      clear: () => clearDatabase(db),
    },
    resetRequest,
    onReady: bringSongs,
    onChange: publishCloudChanges,
    warn: reportProblem,
  });

  // Una canción en pantalla o en cuenta regresiva no se puede eliminar.
  function isSongInUse(id) {
    const active = store.getActive();
    return active?.songId === id || active?.countdown?.songId === id;
  }

  // Trae una sola vez las canciones del archivo songsFile. Con Firebase, espera a conocer los datos de la nube.
  function bringSongs() {
    if (!songsFile) return;
    try {
      if (transferSongs(db, { filename: songsFile, repertoire, validateSong })) publishCloudChanges(new Set(['canciones']));
    } catch (error) {
      reportProblem?.(`No se pudieron traer las canciones de ${songsFile}. ${error.message}`);
    }
  }

  function isInvited(id) {
    return pilotMusicianIds.has(id) || auth.isMember(id);
  }

  // Músicos que ve el coordinador: los de las instalaciones anteriores y los registrados.
  function teamRoster() {
    const pilotMusicians = musicians.filter(({ id }) => auth.hasMusician(id))
      .map((member) => ({ ...member, role: auth.positionFor(member.id) || member.role }));
    const registered = auth.teamMembers().filter(({ id }) => !pilotMusicianIds.has(id));
    return [...pilotMusicians, ...registered.map(({ position, ...member }) => ({ ...member, role: position || 'Músico' }))]
      .map((member) => ({ ...member, name: firstName(member.name) }));
  }

  // Un servicio creado desde un evento, en versiones anteriores, solo admite a sus convocados.
  function canJoinService(service, userId) {
    return isInvited(userId) && (!service?.event || service.event.participantIds.includes(userId));
  }

  function isTeamMember(user) {
    return user && (user.role === 'coordinator' || isInvited(user.id));
  }

  // Avisa de un mensaje nuevo. El autor recibe 0 para que su propio mensaje no cuente como pendiente.
  function notifyChat({ id, authorId }) {
    // El aviso viaja por el canal existente. El historial se consulta solo dentro de Chat.
    for (const [response, token] of connections) {
      const user = auth.getSession(token);
      if (isTeamMember(user)) sendToConnection(response, `event: chat\ndata: ${user.id === authorId ? 0 : id}\n\n`);
    }
  }

  const chatChangeNotice = 'event: chat-change\ndata: changed\n\n';

  // Pide volver a leer el chat tras editar, ocultar o eliminar. Con accountId, solo a los dispositivos de esa cuenta.
  function notifyChatChange(accountId) {
    for (const [response, token] of connections) {
      const user = auth.getSession(token);
      if (isTeamMember(user) && (accountId === undefined || user.id === accountId)) {
        sendToConnection(response, chatChangeNotice);
      }
    }
  }

  // Borra los mensajes temporales vencidos y programa la próxima revisión. Espera una parte del plazo,
  // entre un minuto y un día, porque borrarlos en grupo ahorra lecturas de Firestore.
  function removeExpiredMessages() {
    if (chat.removeExpired()) {
      notifyChatChange();
      cloudSync?.notify();
    }
    scheduleChatCleanup();
  }

  function scheduleChatCleanup() {
    // El servidor pudo cerrarse mientras se consultaba Firebase.
    if (!db.isOpen) return;
    clearTimeout(chatCleanupTimer);
    const minutes = Math.min(Math.max((chat.lifetimeMinutes() || dayMinutes) / 24, 1), dayMinutes);
    chatCleanupTimer = setTimeout(checkExpiredMessages, minutes * 60 * 1000).unref();
  }

  // En otra PC pudieron ampliar o desactivar el plazo. Con Firebase, no se borra nada sin consultarlo antes.
  async function checkExpiredMessages() {
    try {
      if (cloudSync && chat.hasExpired() && !await cloudSync.connect()) scheduleChatCleanup();
      else removeExpiredMessages();
    } catch (error) {
      console.error('No se pudieron borrar los mensajes vencidos.', error);
      scheduleChatCleanup();
    }
  }

  const calendarNotice = 'event: calendar\ndata: changed\n\n';

  function notifyCalendar() {
    for (const [response, token] of connections) {
      if (isTeamMember(auth.getSession(token))) sendToConnection(response, calendarNotice);
    }
  }

  // Estado del servicio con la canción transpuesta. Es el mismo para todos. stateEvent() lo adapta a cada persona.
  function snapshot() {
    const service = store.getActive();
    const settings = { countdownSeconds: store.getCountdownSeconds(), chatLifetimeMinutes: chat.lifetimeMinutes(),
      songParts: store.getSongParts(), songHighlight: store.getSongHighlight() };
    const song = service?.songId ? repertoire.get(service.songId) : null;
    // Otra canción, una edición o el interruptor apagado dejan sin efecto la parte señalada.
    if (currentPart && (!settings.songParts || currentPart.serviceId !== service?.id || currentPart.songId !== song?.id ||
        currentPart.revision !== song.revision)) currentPart = undefined;
    if (!song) {
      projectedChart = undefined;
      return { service, song: null, settings };
    }
    const savedCapo = song.capo ?? 0;
    const capo = store.getCapo(service.id) ?? savedCapo;
    const selectedTone = store.getTone(service.id);
    // Sin un tono elegido en vivo, conserva las formas y desplaza el tono que suena.
    // Una selección de tono invierte el anclaje y ajusta las formas para mantener ese tono.
    const tone = selectedTone ?? transposeTone(song.tone, capo - savedCapo, song.mode);
    const shapeTone = selectedTone === undefined
      ? transposeTone(song.tone, -savedCapo, song.mode)
      : transposeTone(selectedTone, -capo, song.mode);
    if (projectedChart?.id !== song.id || projectedChart.revision !== song.revision ||
        projectedChart.tone !== tone || projectedChart.capo !== capo || projectedChart.shapeTone !== shapeTone) {
      projectedChart = { revision: song.revision, ...arrangeSong(song, tone, capo, shapeTone) };
    }
    return { service, song: projectedChart, settings };
  }

  // El coordinador recibe la asistencia general. El músico ve su ingreso y, al unirse, la canción activa.
  // La cuenta regresiva viaja como tiempo restante porque el reloj de cada teléfono puede diferir.
  function stateEvent({ service: active, song, settings }, user, catalog) {
    let service = null;
    if (active && user.role === 'coordinator') {
      service = { ...active, joinedIds: active.joinedIds.filter((id) => isInvited(id) && auth.hasMusician(id)), song };
    } else if (active && canJoinService(active, user.id)) {
      const joined = active.joinedIds.includes(user.id);
      service = { id: active.id, joined, songId: joined ? active.songId : null, song: joined ? song : null };
    }
    if (service?.song && currentPart) service.part = currentPart.mark;
    if (service && active.countdown) {
      const next = repertoire.get(active.countdown.songId);
      service.countdown = next ? { ...active.countdown, title: next.title, tone: next.tone, mode: next.mode, pad: songPad(next),
        remainingMs: Math.min(maxCountdownSeconds * 1000, Math.max(0, active.countdown.endsAt - Date.now())) } : undefined;
    }
    const state = { service, ...(catalog || user.isAdmin ? settings : {}), ...catalog };
    return `data: ${JSON.stringify(state)}\n\n`;
  }

  // Si la salida se satura, se cierra el canal. Al reconectar, el cliente recupera el estado actual.
  function sendToConnection(response, message) {
    if (response.writableNeedDrain) response.destroy();
    else response.write(message);
  }

  // Actualiza el rol, el servicio musical y los permisos sin volver a iniciar sesión.
  function accessEvent(user) {
    return `event: account-access\ndata: ${JSON.stringify(bootstrap(user))}\n\n`;
  }

  const heartbeatEvent = 'event: heartbeat\ndata: alive\n\n';

  // Envía el estado actual a cada dispositivo, o solo la señal de que el canal sigue abierto.
  function publish(heartbeat = false) {
    let state;
    let catalog;
    for (const [response, token] of connections) {
      // La sesión puede caducar mientras el teléfono mantiene abierto el canal.
      const user = auth.getSession(token);
      if (!user) {
        connections.delete(response);
        response.end();
      }
      else if (heartbeat) sendToConnection(response, heartbeatEvent);
      else {
        state ??= snapshot();
        const visible = isTeamMember(user) ? (catalog ??= sharedCatalog())[user.role] : undefined;
        sendToConnection(response, stateEvent(state, user, visible));
      }
    }
  }

  // Los tres avisos dejan el chat al día: desde dónde es visible, el último mensaje recibido y volver a leer.
  function chatStatusEvents({ id }) {
    return `event: chat-history\ndata: ${chat.hiddenThrough(id)}\n\nevent: chat\ndata: ${chat.latestIncomingId(id)}\n\n${chatChangeNotice}`;
  }

  // Lleva a los demás dispositivos a la parte que tocó el coordinador. origin permite que el dispositivo que envió
  // la orden ignore su propio aviso. Un salto del popurrí ({ part }) no se guarda. Una parte señalada ({ row, id })
  // queda en currentPart, para que quien se conecta después también vea dónde va el equipo.
  function publishSongPart(service, jump) {
    const message = `event: song-part\ndata: ${JSON.stringify(jump)}\n\n`;
    for (const [response, token] of connections) {
      const user = auth.getSession(token);
      if (user && (user.role === 'coordinator' || (service.joinedIds.includes(user.id) && canJoinService(service, user.id)))) {
        sendToConnection(response, message);
      }
    }
  }

  // Lo que cambió en otra PC llega a los dispositivos por los mismos avisos que un cambio de esta.
  function publishCloudChanges(changed) {
    for (const [response, token] of connections) {
      const user = auth.getSession(token);
      if (!user) continue;
      if (changed.has('usuarios')) sendToConnection(response, accessEvent(user));
      if (changed.has('mensajes') && isTeamMember(user)) sendToConnection(response, chatStatusEvents(user));
    }
    if (changed.has('eventos')) notifyCalendar();
    if (changed.has('ajustes')) checkExpiredMessages();
    publish();
  }

  // Proyecta la canción programada al llegar su hora. El plazo está en SQLite y continúa tras reiniciar el servidor.
  function runCountdown() {
    clearTimeout(countdownTimer);
    const active = store.getActive();
    if (!active?.countdown) return;
    const { songId, endsAt } = active.countdown;
    const remaining = endsAt - Date.now();
    if (remaining > 0) {
      countdownTimer = setTimeout(runCountdown, remaining).unref();
      return;
    }
    if (repertoire.getSetlist().songIds.includes(songId)) store.selectSong(active.id, songId);
    else store.cancelCountdown(active.id);
    publish();
  }

  // Abre el canal de eventos (SSE) de un dispositivo.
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
    const catalog = isTeamMember(user) ? sharedCatalog()[user.role] : undefined;
    const chatStatus = catalog ? chatStatusEvents(user) : '';
    sendToConnection(response, `retry: 1000\n\n${heartbeatEvent}${stateEvent(state, user, catalog)}${accessEvent(user)}${chatStatus}${catalog ? calendarNotice : ''}`);
  }

  function coordinatorCatalog() {
    const setlist = repertoire.getSetlist();
    const { songIds, revision } = repertoire.getToday();
    // Otra PC puede enviar el repertorio de hoy antes que la lista del servicio.
    const today = { songIds: songIds.filter((id) => setlist.songIds.includes(id)), revision };
    return { repertoire: repertoire.list(), setlist, today };
  }

  // El coordinador ve todo el repertorio. El músico, solo las canciones de la lista del servicio.
  function sharedCatalog() {
    const coordinator = coordinatorCatalog();
    const songIds = new Set(coordinator.setlist.songIds);
    const musician = { setlist: coordinator.setlist, repertoire: coordinator.repertoire.filter((song) => songIds.has(song.id)) };
    return { coordinator: { ...coordinator, musicians: teamRoster() }, musician };
  }

  async function login(request, response, previousToken) {
    const { username, password } = await readJson(request);
    if (typeof username !== 'string' || !username.trim() || username.trim().length > 80 ||
        typeof password !== 'string' || password.length < 1 || password.length > 128) {
      throw new RequestError(400, 'Ingresa un usuario y una contraseña válidos.');
    }

    // Se usa la misma forma del nombre que al buscar la cuenta.
    const account = loginKey(username);
    const address = clientAddress(request);
    const tooManyAttempts = () => new RequestError(429, 'Hay demasiados intentos. Inténtalo en un momento.');
    if (loginLimiter.blocked(account, address) || !await loginLimiter.acquire()) throw tooManyAttempts();
    try {
      // Otros intentos pudieron fallar mientras este esperaba su turno.
      if (loginLimiter.blocked(account, address)) throw tooManyAttempts();
      const user = await auth.authenticate(username, password);
      if (!user) {
        loginLimiter.fail(account, address);
        throw new RequestError(401, 'Usuario o contraseña incorrectos.');
      }

      openSession(response, user, previousToken);
      sendJson(response, 200, bootstrap(user));
    } finally {
      loginLimiter.release();
    }
  }

  // Cambia de sesión en el mismo dispositivo sin perder su suscripción a las notificaciones.
  function openSession(response, user, previousToken) {
    const token = auth.createSession(user.id);
    chatPush.renewSession(previousToken, token, user.id);
    endSession(previousToken);
    response.setHeader('Set-Cookie', sessionCookie(token, secureCookies));
  }

  // Los servicios de notificaciones exigen un contacto del remitente: una dirección https: o mailto:.
  function pushContact(request) {
    const contact = URL.parse(process.env.MINISTROS_PUSH_CONTACT ?? publicOrigin ?? request.headers.origin ?? '');
    if (!contact || !['https:', 'mailto:'].includes(contact.protocol) || contact.hostname === 'localhost') {
      throw new RequestError(503, 'Abre Ministros desde su dirección HTTPS para activar las notificaciones.');
    }
    return contact.href;
  }

  async function registerMember(request, response, token) {
    const { name, username, position, password, confirmation } = await readJson(request);
    if (auth.getSession(token)) throw new RequestError(409, 'Cierra sesión para crear otra cuenta.');
    const displayName = typeof name === 'string' ? name.trim().replace(/\s+/gu, ' ') : '';
    const login = typeof username === 'string' ? username.trim().normalize('NFKC') : '';
    if (!/^[\p{L}\p{N}][\p{L}\p{N}._-]{2,31}$/u.test(login)) {
      throw new RequestError(422, 'Elige un usuario de 3 a 32 caracteres, con letras, números, punto, guion o guion bajo.');
    }
    if (!musicalPositions.includes(position)) throw new RequestError(422, 'Selecciona un servicio musical de la lista.');
    if (!/\p{L}/u.test(displayName) || displayName.length > 80 ||
        typeof password !== 'string' || password.trim().length < 8 || password.length > 128 || password !== confirmation) {
      throw new RequestError(422, 'Revisa el nombre y que las contraseñas coincidan y tengan al menos 8 caracteres.');
    }
    if (pendingRegistrations >= 2) throw new RequestError(429, 'Hay otros registros en curso. Intenta en un momento.');
    pendingRegistrations++;
    try {
      // La primera cuenta administra la app. Antes hay que comprobar que Firebase no tenga ya un equipo.
      if (!auth.hasAccounts() && cloudSync && !await cloudSync.connect()) {
        throw new RequestError(503, 'No hay conexión con Firebase. Intenta de nuevo en un momento.');
      }
      const user = await auth.registerMember({ name: displayName, username: login, position, password });
      if (!user) throw new RequestError(409, 'Ese usuario ya está en uso. Elige otro.');
      openSession(response, user, token);
      publish();
      notifyChat(chat.welcomeMessage(user.id));
      chatPush.notifyMember(firstName(user.name), position).catch(() => console.warn('No se pudo notificar el ingreso del nuevo miembro.'));
      return sendJson(response, 201, bootstrap(user));
    } finally {
      pendingRegistrations--;
    }
  }

  // Cierra también los canales abiertos con esa sesión, por ejemplo en otras pestañas.
  function endSession(token) {
    if (!token) return;
    chatPush.signOut(token);
    auth.closeSession(token);
    for (const [response, sessionToken] of connections) {
      if (sessionToken === token) {
        connections.delete(response);
        response.end();
      }
    }
  }

  // Lo que la app necesita saber de la persona al abrirse o cuando cambian sus permisos.
  function bootstrap(user) {
    const isCoordinator = user.role === 'coordinator';
    const invited = !isCoordinator && isInvited(user.id);
    return { user: { ...user, isAdmin: Boolean(user.isAdmin), name: firstName(user.name),
      username: auth.usernameFor(user.id), position: auth.positionFor(user.id) }, invited, leader: firstName(auth.leaderName()),
      musicians: isCoordinator ? teamRoster() : [], tones: isCoordinator ? tones : [] };
  }

  // Lista los miembros, también para el coordinador, o aplica un cambio, solo de un administrador. auth-store.js vuelve a comprobar los permisos al guardar.
  async function manageMembers(request, response, token, action) {
    const user = auth.getSession(token);
    if (!user) throw new RequestError(401, 'Inicia sesión para continuar.');
    if (!user.isAdmin && (action || user.role !== 'coordinator')) {
      throw new RequestError(403, 'Tu cuenta no tiene permiso para realizar esta acción.');
    }
    if (!action) {
      cloudSync?.refresh('usuarios');
      const members = auth.manageableMembers().map((member) => ({
        ...member,
        canChangeAccess: Boolean(user.isAdmin) && member.id !== user.id && !isProtected(member),
        canResetPassword: Boolean(user.isAdmin) && (!isProtected(member) || user.id === member.id),
        canDelete: Boolean(user.isAdmin) && member.id !== user.id && !isProtected(member),
      }));
      return sendJson(response, 200, members);
    }

    const { id, role, isAdmin, position, password, confirmation } = await readJson(request);
    if (typeof id !== 'string' || !id || id.length > 128) throw new RequestError(422, 'Selecciona un miembro válido.');
    let result;
    const changes = {};
    if (action === 'delete') {
      result = auth.deleteMember(token, id);
    } else {
      const editingAll = action === 'update';
      const editsRole = action === 'access' || (editingAll && (role !== undefined || isAdmin !== undefined));
      const editsPosition = action === 'position' || (editingAll && position !== undefined);
      const editsPassword = action === 'password' || (editingAll && (password !== undefined || confirmation !== undefined));
      if (!editsRole && !editsPosition && !editsPassword) throw new RequestError(422, 'Selecciona un cambio para guardar.');
      if (editsRole) {
        const needsRole = action === 'access' || role !== undefined;
        if ((needsRole && !['coordinator', 'musician'].includes(role)) ||
            (isAdmin !== undefined && typeof isAdmin !== 'boolean')) {
          throw new RequestError(422, 'Selecciona un rol válido.');
        }
        Object.assign(changes, { role, isAdmin });
      }
      if (editsPosition) {
        if (!musicalPositions.includes(position)) throw new RequestError(422, 'Selecciona un servicio musical de la lista.');
        changes.position = position;
      }
      if (editsPassword) {
        if (typeof password !== 'string' || password.trim().length < 8 ||
            password.length > 128 || password !== confirmation) {
          throw new RequestError(422, 'Las contraseñas deben coincidir y tener al menos 8 caracteres.');
        }
        changes.password = password;
      }
      result = await auth.changeMemberDetails(token, id, changes);
    }
    if (result === 'unauthorized') throw new RequestError(401, 'Inicia sesión para continuar.');
    if (result === 'forbidden') throw new RequestError(403, 'Tu cuenta no tiene permiso para realizar esta acción.');
    if (result === 'missing') throw new RequestError(404, 'No se encontró el miembro.');
    if (changes.role !== undefined || changes.isAdmin !== undefined || changes.position !== undefined) {
      for (const [stream, sessionToken] of connections) {
        const current = auth.getSession(sessionToken);
        if (current?.id === id) sendToConnection(stream, accessEvent(current));
      }
    }
    publish();
    return response.writeHead(204, { 'Cache-Control': 'no-store' }).end();
  }

  function requireCoordinator(token) {
    const current = auth.getSession(token);
    if (!current) throw new RequestError(401, 'Inicia sesión para continuar.');
    if (current.role !== 'coordinator') throw new RequestError(403, 'Esta acción requiere el rol de coordinador.');
    return current;
  }

  function validateSongIds(songIds) {
    if (!Array.isArray(songIds) || songIds.length > setlistLimit || new Set(songIds).size !== songIds.length ||
        !songIds.every((id) => typeof id === 'string' && repertoire.get(id))) {
      throw new RequestError(422, 'La lista admite hasta 50 canciones del repertorio, sin repetir.');
    }
  }

  // Con songId agrega o quita una canción. Repetir la orden no la duplica. Con songIds guarda el orden completo.
  function writeToday({ songId, included, songIds, revision }) {
    const today = repertoire.getToday();
    const listed = repertoire.getSetlist().songIds;
    if (songIds !== undefined) {
      validateSongIds(songIds);
      if (!songIds.every((id) => listed.includes(id))) throw new RequestError(422, 'El repertorio de hoy solo admite canciones de la lista del servicio.');
      if (!Number.isSafeInteger(revision) || !repertoire.updateToday(songIds, revision)) {
        throw new RequestError(409, 'El repertorio de hoy cambió en otro dispositivo. Revísalo y vuelve a intentarlo.');
      }
      return;
    }
    if (typeof songId !== 'string' || typeof included !== 'boolean') throw new RequestError(422, 'Elige una canción de la lista.');
    if (included === today.songIds.includes(songId)) return;
    if (included && !listed.includes(songId)) throw new RequestError(422, 'La canción ya no está en la lista del servicio.');
    const others = today.songIds.filter((id) => id !== songId && listed.includes(id));
    repertoire.updateToday(included ? [...others, songId] : others, today.revision);
  }

  // Vista previa de una canción, orden de las listas o edición de una canción guardada.
  // Las revisiones evitan sobrescribir un cambio hecho en otro dispositivo.
  async function writeRepertoire(request, token, route, id) {
    const body = await readJson(request, songRequestLimit);
    requireCoordinator(token);
    if (route === 'preview') {
      const rescan = body?.rescan === true;
      const song = validateSong(body, { rescan });
      const preview = arrangeSong(song);
      const chordCount = rescan ? preview.layout?.reduce((total, { parts }) => total + parts.filter(({ chord }) => chord).length, 0) ?? 0 : 0;
      return { ...preview, editableRows: editableChordRows(song.source),
        ...(rescan && { rescannedSource: song.source, chordCount }) };
    }
    if (route === 'setlist') {
      const { songIds, revision } = body;
      validateSongIds(songIds);
      const active = store.getActive();
      if (active?.songId && !songIds.includes(active.songId) && repertoire.getSetlist().songIds.includes(active.songId)) {
        throw new RequestError(409, 'Cambia de canción o finaliza el servicio antes de quitar la que está en pantalla.');
      }
      if (active?.countdown && !songIds.includes(active.countdown.songId)) {
        throw new RequestError(409, 'Cancela la cuenta regresiva antes de quitar la canción programada.');
      }
      if (body.serviceId !== undefined || !Number.isSafeInteger(revision) || !repertoire.updateSetlist(songIds, revision)) {
        throw new RequestError(409, 'La lista cambió en otro dispositivo. Revisa el orden y vuelve a intentarlo.');
      }
    } else if (route === 'today') {
      writeToday(body);
    } else {
      const song = validateSong(body, { rescan: true, preserveInline: true });
      if (!Number.isSafeInteger(song.revision) || !repertoire.update(id, song)) {
        throw new RequestError(409, 'La canción cambió. Vuelve a abrirla antes de guardar.');
      }
    }
    publish();
    return null;
  }

  // Convierte un Word, PDF o imagen en un borrador para el editor. No guarda la canción.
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
    try {
      const file = await readBody(request, importLimit);
      let draft;
      try {
        draft = await readSongDocument(file, format);
      } catch (error) {
        throw new RequestError(422, error.message);
      }
      requireCoordinator(token);
      // Las páginas abiertas de versiones anteriores usan este ID al guardar. El editor actual crea el suyo.
      return { ...draft, importId: randomUUID() };
    } finally {
      pendingImports--;
    }
  }

  // El editor crea el ID al abrirse. Guardar no depende de una lectura previa ni de un plazo.
  async function saveNewSong(request, token, id) {
    const song = validateSong(await readJson(request, songRequestLimit), { rescan: true, preserveInline: true });
    const author = requireCoordinator(token);
    const result = repertoire.importSong(id, song);
    if (result === 'full') throw new RequestError(409, 'La lista está llena. Quita una canción antes de guardar esta.');
    if (result === 'exists') {
      // El primer intento pudo guardarse sin que llegara la respuesta. Aplica las correcciones hechas después.
      const saved = repertoire.get(id);
      const changed = ['title', 'artist', 'externalUrl', 'tone', 'mode', 'capo', 'pad', 'source']
        .some((field) => song[field] !== undefined && song[field] !== saved[field]);
      if (!changed) return { id, ...coordinatorCatalog() };
      if (!repertoire.update(id, { ...song, revision: 1 })) {
        throw new RequestError(409, 'Esta canción ya se guardó y cambió después. Ábrela desde la lista para editarla.');
      }
    }
    publish();
    if (result === 'imported') {
      chatPush.notifySong({ id, ...song }, author.id).catch(() => console.warn('No se pudo notificar la canción nueva.'));
    }
    return { id, ...coordinatorCatalog() };
  }

  // Órdenes del servicio en vivo. Los músicos solo pueden unirse. El resto corresponde al coordinador.
  async function handleAction(request, action, token) {
    const body = await readJson(request);
    const user = auth.getSession(token);
    if (!user) throw new RequestError(401, 'Inicia sesión para continuar.');
    if (action === 'join' ? user.role !== 'musician' || !isInvited(user.id) : user.role !== 'coordinator') {
      throw new RequestError(403, 'Tu cuenta no tiene permiso para realizar esta acción.');
    }
    const active = store.getActive();

    // Las solicitudes repetidas de inicio son válidas y conservan el servicio activo.
    if (action === 'start') {
      // Un cliente anterior puede conservar abierta la pantalla eliminada del evento.
      if (body.eventId !== undefined) throw new RequestError(422, 'Inicia el servicio desde Inicio.');
      if (!active && store.start()) publish();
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

    if (action === 'song' || action === 'countdown') {
      if (!repertoire.getSetlist().songIds.includes(body.songId)) {
        throw new RequestError(422, 'Agrega la canción a la lista del servicio antes de proyectarla.');
      }
      if (action === 'countdown') {
        if (active.songId === body.songId || active.countdown?.songId === body.songId) return;
        store.scheduleSong(active.id, body.songId, Date.now() + store.getCountdownSeconds() * 1000);
      } else if (active.songId !== body.songId) store.selectSong(active.id, body.songId);
      else if (!store.cancelCountdown(active.id)) return;
      runCountdown();
    } else if (action === 'cancel-countdown') {
      if (!active.countdown || active.countdown.endsAt !== body.endsAt || active.countdown.songId !== body.songId) return;
      store.cancelCountdown(active.id);
      runCountdown();
    } else if (action === 'tone' || action === 'capo' || action === 'reset-song' || action === 'part') {
      if (!active.songId || active.songId !== body.songId) {
        throw new RequestError(409, 'La canción en pantalla cambió.');
      }
      if (action === 'part') {
        const { song, settings } = snapshot();
        if (body.row !== undefined) {
          if (!settings.songParts) throw new RequestError(409, 'Los botones de partes están desactivados.');
          // Sin layout, la app arma las filas a partir de las secciones.
          const rows = (song.mobileLayout ?? song.layout)?.length ?? 10_000;
          if (!Number.isInteger(body.row) || body.row < 0 || body.row >= rows || !/^[0-9a-f]{32}$/.test(body.origin)) {
            throw new RequestError(422, 'Esa parte ya no está en la canción.');
          }
          const mark = { row: body.row, id: randomUUID(), origin: body.origin };
          currentPart = { serviceId: active.id, songId: song.id, revision: song.revision, mark };
          publishSongPart(active, { songId: song.id, ...mark });
          return;
        }
        const parts = (song.layout ?? song.sections).filter(({ songPart }) => songPart);
        if (!Number.isInteger(body.part) || !parts[body.part] || !/^[0-9a-f]{32}$/.test(body.origin)) {
          throw new RequestError(422, 'Esa parte ya no está en la canción.');
        }
        publishSongPart(active, { songId: body.songId, part: body.part, origin: body.origin });
        return;
      }
      if (action === 'reset-song') {
        // La misma transacción que inicia una proyección limpia los dos ajustes en vivo.
        store.selectSong(active.id, active.songId, { keepCountdown: true });
        publish();
        return;
      }
      if (action === 'capo') {
        validateCapo(body.capo);
        const song = repertoire.get(active.songId);
        if (store.setCapo(active.id, body.capo === song.capo ? null : body.capo)) publish();
        return;
      }
      if (!isTone(body.tone)) throw new RequestError(422, 'Elige un tono válido.');
      // Elegir el tono original también lo fija para los siguientes cambios de traste.
      if (!store.setTone(active.id, body.tone)) return;
    } else {
      store.end(active.id);
      runCountdown();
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

      // Las escrituras llegan por POST. El sincronizador compara y sube solo lo que cambió.
      if (method === 'POST') response.once('finish', () => cloudSync?.notify());
      const token = readSessionToken(request);
      if (method === 'POST' && path === '/api/login') return await login(request, response, token);
      if (method === 'POST' && path === '/api/register') return await registerMember(request, response, token);
      if (method === 'POST' && path === '/api/logout') {
        endSession(token);
        response.writeHead(204, { 'Set-Cookie': sessionCookie(null, secureCookies), 'Cache-Control': 'no-store' }).end();
        return;
      }

      const memberAction = method === 'POST' && /^\/api\/members\/(access|position|password|update|delete)$/u.exec(path)?.[1];
      if (memberAction || (method === 'GET' && path === '/api/members')) {
        return await manageMembers(request, response, token, memberAction);
      }

      if (method === 'POST' && path === '/api/settings/countdown') {
        const body = await readJson(request);
        const user = auth.getSession(token);
        if (!user) throw new RequestError(401, 'Inicia sesión para continuar.');
        if (!user.isAdmin) throw new RequestError(403, 'Solo un administrador puede cambiar la cuenta regresiva.');
        const seconds = body?.seconds;
        if (!Number.isInteger(seconds) || seconds < minCountdownSeconds || seconds > maxCountdownSeconds) {
          throw new RequestError(422, `Indica entre ${minCountdownSeconds} y ${maxCountdownSeconds} segundos enteros.`);
        }
        store.setCountdownSeconds(seconds);
        publish();
        return response.writeHead(204, { 'Cache-Control': 'no-store' }).end();
      }

      if (method === 'POST' && path === '/api/settings/song-parts') {
        const body = await readJson(request);
        const user = auth.getSession(token);
        if (!user) throw new RequestError(401, 'Inicia sesión para continuar.');
        if (!user.isAdmin) throw new RequestError(403, 'Solo un administrador puede cambiar los botones de partes.');
        if (typeof body?.enabled !== 'boolean') throw new RequestError(422, 'Indica si los botones de partes están activos.');
        store.setSongParts(body.enabled);
        publish();
        return response.writeHead(204, { 'Cache-Control': 'no-store' }).end();
      }

      if (method === 'POST' && path === '/api/settings/song-highlight') {
        const body = await readJson(request);
        const user = auth.getSession(token);
        if (!user) throw new RequestError(401, 'Inicia sesión para continuar.');
        if (!user.isAdmin) throw new RequestError(403, 'Solo un administrador puede cambiar el resaltado de partes.');
        const highlight = readSongHighlight(body);
        if (!highlight) throw new RequestError(422, 'Revisa el color, la intensidad, los parpadeos y la velocidad de cada tema.');
        store.setSongHighlight(highlight);
        publish();
        return response.writeHead(204, { 'Cache-Control': 'no-store' }).end();
      }

      if (path === '/api/profile' && (method === 'GET' || method === 'POST')) {
        let user = auth.getSession(token);
        if (!user) throw new RequestError(401, 'Inicia sesión para continuar.');
        if (method === 'POST') {
          const { photo } = await readJson(request, encodedProfilePhotoLimit + 128);
          user = auth.getSession(token);
          if (!user) throw new RequestError(401, 'Inicia sesión para continuar.');
          auth.saveProfilePhoto(user.id, decodeProfilePhoto(photo));
        }
        return sendJson(response, 200, auth.profile(user.id));
      }

      if (path === '/api/chat/notifications' && (method === 'GET' || method === 'POST')) {
        const user = auth.getSession(token);
        if (!user) throw new RequestError(401, 'Inicia sesión para continuar.');
        if (!isTeamMember(user)) throw new RequestError(403, 'El chat es para el equipo convocado.');
        if (method === 'GET') return sendJson(response, 200, { publicKey: chatPush.publicKey });
        const body = await readJson(request, 8192);
        if (!auth.getSession(token)) throw new RequestError(401, 'Inicia sesión para continuar.');
        const { action, endpoint } = body;
        if (action === 'enable' || action === 'reconcile') {
          const subscription = validPushSubscription(body.subscription ?? {});
          if (!subscription) throw new RequestError(422, 'El servicio de notificaciones de este navegador no es compatible.');
          if (action === 'reconcile') {
            chatPush.reconcile(subscription, user.id);
            return sendJson(response, 200, { enabled: chatPush.status(subscription.endpoint, user.id) });
          }
          chatPush.enable(subscription, user.id, token, pushContact(request));
          return sendJson(response, 200, { enabled: true });
        }
        if ((action !== 'status' && action !== 'disable') || typeof endpoint !== 'string' || endpoint.length > 2048) {
          throw new RequestError(422, 'No se pudo identificar este dispositivo.');
        }
        if (action === 'disable') chatPush.disable(endpoint, user.id);
        return sendJson(response, 200, { enabled: chatPush.status(endpoint, user.id) });
      }

      if (path === '/api/chat/clear' && method === 'POST') {
        const user = auth.getSession(token);
        if (!user) throw new RequestError(401, 'Inicia sesión para continuar.');
        if (!isTeamMember(user)) throw new RequestError(403, 'El chat es para el equipo convocado.');
        const { everyone } = await readJson(request);
        if (everyone) {
          if (!auth.getSession(token)?.isAdmin) throw new RequestError(403, 'Solo un administrador puede vaciar el chat de todos.');
          chat.clearAll();
          notifyChatChange();
        }
        const hiddenThrough = chat.clear(user.id);
        for (const [connection, sessionToken] of connections) {
          if (auth.getSession(sessionToken)?.id === user.id) {
            sendToConnection(connection, `event: chat-history\ndata: ${hiddenThrough}\n\n`);
          }
        }
        return sendJson(response, 200, { hiddenThrough });
      }

      if (path === '/api/chat/lifetime' && method === 'POST') {
        const { minutes } = await readJson(request);
        const user = auth.getSession(token);
        if (!user) throw new RequestError(401, 'Inicia sesión para continuar.');
        if (!user.isAdmin) throw new RequestError(403, 'Solo un administrador puede cambiar los mensajes temporales.');
        if (!isChatLifetime(minutes)) throw new RequestError(422, 'Elige una de las duraciones disponibles.');
        chat.setLifetimeMinutes(minutes);
        publish();
        removeExpiredMessages();
        return response.writeHead(204, { 'Cache-Control': 'no-store' }).end();
      }

      const chatAction = method === 'POST' && /^\/api\/chat\/messages\/(\d+)\/(edit|hide|delete)$/u.exec(path);
      if (chatAction) {
        const [, rawId, action] = chatAction;
        const id = Number(rawId);
        if (!Number.isSafeInteger(id) || id < 1) throw new RequestError(422, 'Selecciona un mensaje válido.');
        const { text } = await readJson(request, 16 * 1024);
        const user = auth.getSession(token);
        if (!user) throw new RequestError(401, 'Inicia sesión para continuar.');
        if (!isTeamMember(user)) throw new RequestError(403, 'El chat es para el equipo convocado.');
        if (action === 'edit' && (typeof text !== 'string' || !text.trim() || text.length > 2000)) {
          throw new RequestError(422, 'Escribe un mensaje de hasta 2 000 caracteres.');
        }
        const result = chat.change(user, id, action, action === 'edit' ? text.trim() : undefined);
        if (result === 'forbidden') throw new RequestError(403, 'Solo puedes editar o eliminar para todos tus propios mensajes.');
        if (result === 'missing') throw new RequestError(404, 'Este mensaje ya no está disponible.');
        notifyChatChange(action === 'hide' ? user.id : undefined);
        return response.writeHead(204, { 'Cache-Control': 'no-store' }).end();
      }

      const chatAvatar = method === 'GET' && /^\/api\/chat\/avatars\/([a-z0-9-]{1,80})$/iu.exec(path);
      if (chatAvatar) {
        const user = auth.getSession(token);
        if (!user) throw new RequestError(401, 'Inicia sesión para continuar.');
        if (!isTeamMember(user)) throw new RequestError(403, 'El chat es para el equipo convocado.');
        const photo = chat.avatar(chatAvatar[1]);
        if (!photo) throw new RequestError(404, 'No se encontró la foto de perfil.');
        return sendPrivateImage(request, response, photo, 'image/jpeg');
      }

      if (path === '/api/chat' && (method === 'GET' || method === 'POST')) {
        const user = auth.getSession(token);
        if (!user) throw new RequestError(401, 'Inicia sesión para continuar.');
        if (!isTeamMember(user)) throw new RequestError(403, 'El chat es para el equipo convocado.');
        if (method === 'GET') {
          const before = url.searchParams.get('before') ?? undefined;
          const after = url.searchParams.get('after') ?? undefined;
          const unreadAfter = url.searchParams.get('unreadAfter') ?? undefined;
          const countAfter = url.searchParams.get('countAfter') ?? undefined;
          const cursors = [before, after, unreadAfter, countAfter].filter((cursor) => cursor !== undefined);
          if (cursors.length > 1 || cursors.some((cursor) => !/^\d+$/u.test(cursor) || !Number.isSafeInteger(Number(cursor)))) {
            throw new RequestError(422, 'No se pudo ubicar esa parte del historial.');
          }
          if (countAfter !== undefined) {
            return sendJson(response, 200, { count: chat.unreadCount(user.id, Number(countAfter)) });
          }
          if (unreadAfter !== undefined) {
            return sendJson(response, 200, chat.open(user.id, Number(unreadAfter)));
          }
          return sendJson(response, 200, chat.list(user.id, {
            before: before === undefined ? undefined : Number(before),
            after: after === undefined ? undefined : Number(after),
          }));
        }
        const { text, clientId, subscription } = await readJson(request, 16 * 1024);
        const author = auth.getSession(token);
        if (!author) throw new RequestError(401, 'Inicia sesión para continuar.');
        if (!isTeamMember(author)) throw new RequestError(403, 'El chat es para el equipo convocado.');
        if (typeof text !== 'string' || !text.trim() || text.length > 2000 ||
            typeof clientId !== 'string' || !/^[a-f0-9]{32}$/u.test(clientId)) {
          throw new RequestError(422, 'Escribe un mensaje de hasta 2 000 caracteres.');
        }
        const { message, created } = chat.send({ ...author, name: firstName(author.name) }, clientId, text.trim());
        if (!message) throw new RequestError(409, 'El mensaje quedó en el historial anterior.');
        // Comprueba el dispositivo que envió el mensaje antes de seleccionar los destinatarios.
        const sendingDevice = validPushSubscription(subscription ?? {});
        if (sendingDevice) chatPush.reconcile(sendingDevice, author.id);
        if (created) {
          notifyChat(message);
          chatPush.notify(message).catch(() => console.warn('No se pudieron enviar las notificaciones de chat.'));
        }
        return sendJson(response, created ? 201 : 200, message);
      }

      const isBootstrap = method === 'GET' && path === '/api/session';
      const isEvents = method === 'GET' && path === '/api/events';
      const coverRoute = /^\/api\/calendar\/([a-f0-9-]{36})\/cover$/u.exec(path);
      const eventWriteRoute = method === 'POST' && /^\/api\/calendar\/([a-f0-9-]{36})(\/delete)?$/u.exec(path);
      if (path === '/api/calendar' || coverRoute || eventWriteRoute) {
        const user = auth.getSession(token);
        if (!user) throw new RequestError(401, 'Inicia sesión para continuar.');
        if (!isTeamMember(user)) throw new RequestError(403, 'El calendario es para los miembros del grupo.');
        const coordinator = user.role === 'coordinator';
        if (method === 'GET') {
          if (coverRoute) {
            const file = calendar.cover(coverRoute[1]);
            if (!file) throw new RequestError(404, 'No se encontró la portada.');
            return sendPrivateImage(request, response, file.cover, file.cover_type);
          }
          return sendJson(response, 200, calendar.list());
        }
        if (method === 'POST' && (path === '/api/calendar' || eventWriteRoute)) {
          if (!coordinator) throw new RequestError(403, 'Solo el coordinador puede administrar eventos.');
          const body = await readJson(request, encodedCoverLimit + 4096);
          const author = requireCoordinator(token);
          if (!eventWriteRoute) {
            const event = calendar.create(validateCalendarEvent(body));
            notifyCalendar();
            chatPush.notifyEvent(event, author.id).catch(() => console.warn('No se pudo notificar el evento nuevo.'));
            return sendJson(response, 201, event);
          }
          if (!Number.isSafeInteger(body.revision) || body.revision < 1) {
            throw new RequestError(422, 'Vuelve a abrir el evento antes de modificarlo.');
          }
          const [, eventId, deleteEvent] = eventWriteRoute;
          if (deleteEvent) {
            if (!calendar.remove(eventId, body.revision)) {
              throw new RequestError(409, 'El evento cambió. Vuelve a abrirlo antes de eliminarlo.');
            }
            notifyCalendar();
            return response.writeHead(204, { 'Cache-Control': 'no-store' }).end();
          }
          const result = calendar.update(eventId, body.revision, validateCalendarEvent(body));
          if (!result) throw new RequestError(404, 'No se encontró el evento.');
          if (result.conflict) throw new RequestError(409, 'El evento cambió. Vuelve a abrirlo antes de guardar.');
          notifyCalendar();
          return sendJson(response, 200, result.event);
        }
      }
      const repertoireRoute = /^\/api\/repertoire\/(setlist|today|preview|import|imports\/([a-f0-9-]{36})|songs\/([a-z0-9-]{1,64})(\/delete)?)$/.exec(path);
      if (repertoireRoute && (method === 'GET' || method === 'POST')) {
        const user = auth.getSession(token);
        if (!user) throw new RequestError(401, 'Inicia sesión para continuar.');
        if (user.role !== 'coordinator') throw new RequestError(403, 'Solo el coordinador administra el repertorio.');
        const [, route, importId, id, deleteSong] = repertoireRoute;
        if (method === 'GET' && id && !deleteSong) {
          const song = repertoire.get(id);
          if (!song) throw new RequestError(404, 'No se encontró la canción.');
          return sendJson(response, 200, song);
        }
        if (method === 'POST') {
          if (route === 'import') return sendJson(response, 200, await importDocument(request, token, url.searchParams.get('format')));
          if (importId) return sendJson(response, 200, await saveNewSong(request, token, importId));
          if (deleteSong) {
            if (isSongInUse(id)) throw new RequestError(409, 'La canción está en pantalla o programada. Cambia de canción antes de eliminarla.');
            // Repetir la solicitud no falla si la canción ya se eliminó.
            if (repertoire.remove(id)) publish();
            return response.writeHead(204, { 'Cache-Control': 'no-store' }).end();
          }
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
        if (!isTeamMember(user)) throw new RequestError(403, 'Tu cuenta no está convocada.');
        const [, id] = songDetails;
        const song = repertoire.getSetlist().songIds.includes(id) ? repertoire.get(id) : null;
        if (!song) throw new RequestError(404, 'La canción no está en la lista del servicio.');
        const fret = url.searchParams.get('capo');
        if (fret === null) return sendJson(response, 200, arrangeSong(song));
        const capo = /^(?:[0-9]|1[0-2])$/u.test(fret) ? Number(fret) : NaN;
        validateCapo(capo);
        const tone = url.searchParams.get('tone') ?? song.tone;
        if (!isTone(tone)) throw new RequestError(422, 'Elige un tono válido.');
        // Calcula las formas solicitadas para Guitarra sin escribir en la proyección.
        return sendJson(response, 200, arrangeSong(song, tone, capo));
      }
      const action = /^\/api\/service\/(start|join|song|countdown|cancel-countdown|tone|capo|reset-song|part|end)$/.exec(path)?.[1];
      if (isBootstrap || isEvents || (method === 'POST' && action)) {
        const user = auth.getSession(token);
        if (!user) throw new RequestError(401, 'Inicia sesión para continuar.');
        if (isBootstrap) {
          // Quien abre la app ve los roles que se hayan corregido en la consola de Firebase.
          cloudSync?.refresh('usuarios');
          // Renueva la cookie al abrir la app para que acompañe a la sesión extendida.
          response.setHeader('Set-Cookie', sessionCookie(token, secureCookies));
          return sendJson(response, 200, bootstrap(user));
        }
        if (isEvents) return subscribe(response, user, token);
        await handleAction(request, action, token);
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

  // El latido evita que un proxy cierre el canal en las pausas. El cliente se reconecta si deja de recibirlo.
  const heartbeat = setInterval(() => publish(true), 15_000).unref();
  runCountdown();
  if (cloudSync) cloudSync.sync();
  else bringSongs();
  checkExpiredMessages();
  server.on('close', () => {
    cloudSync?.close();
    clearInterval(heartbeat);
    clearTimeout(countdownTimer);
    clearTimeout(chatCleanupTimer);
    chatPush.close();
    db.close();
  });

  return server;
}
