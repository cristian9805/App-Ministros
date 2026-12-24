// Notificaciones Web Push: el chat, los miembros, los eventos y las canciones nuevas.
// Las claves se crean una vez por instalación. Cada suscripción pertenece a un dispositivo y a su sesión.

import { createHash, ECDH } from 'node:crypto';
import webPush from 'web-push';

function endpointUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) return null;
  const url = URL.parse(value);
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port || url.hash) return null;
  const host = url.hostname;
  // Solo se envían solicitudes a servicios de entrega de notificaciones conocidos.
  if (host !== 'fcm.googleapis.com' && host !== 'updates.push.services.mozilla.com' &&
      host !== 'web.push.apple.com' && !host.endsWith('.web.push.apple.com') &&
      !host.endsWith('.notify.windows.com')) return null;
  return url.href;
}

// Comprueba que la clave del navegador sea un punto válido de la curva P-256.
function publicKeyValid(value) {
  if (typeof value !== 'string' || !/^[\w-]{87}$/u.test(value)) return false;
  try {
    ECDH.convertKey(value, 'prime256v1', 'base64url');
    return Buffer.from(value, 'base64url').length === 65;
  } catch {
    return false;
  }
}

// Devuelve solo los campos necesarios de la suscripción, o null si no es válida.
export function validPushSubscription({ endpoint, keys } = {}) {
  const url = endpointUrl(endpoint);
  if (!url || !publicKeyValid(keys?.p256dh) || typeof keys?.auth !== 'string' || !/^[\w-]{22}$/u.test(keys.auth)) return null;
  return { endpoint: url, keys: { p256dh: keys.p256dh, auth: keys.auth } };
}

// Un teléfono apagado recibe el aviso al conectarse si no pasó este plazo, en segundos.
const chatLifetime = 60 * 60;
const newsLifetime = 24 * 60 * 60;

// El calendario del equipo usa la hora de Costa Rica.
const eventDate = new Intl.DateTimeFormat('es-CR', {
  timeZone: 'America/Costa_Rica', weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit',
});

const sessionHash = (token) => createHash('sha256').update(token).digest('hex');

// Recorta por caracteres completos para no partir un emoji.
function notificationPreview(text, limit) {
  const characters = [...text];
  return characters.length > limit ? characters.slice(0, limit).join('').trimEnd() + '…' : text;
}

export function createChatPush(db, deliver = webPush.sendNotification) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS chat_push_identity (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      public_key TEXT NOT NULL,
      private_key TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS chat_push_devices (
      endpoint TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES accounts(id),
      session_hash TEXT NOT NULL,
      subject TEXT NOT NULL,
      subscription TEXT NOT NULL
    ) STRICT;
  `);
  const readKeys = db.prepare('SELECT public_key AS publicKey, private_key AS privateKey FROM chat_push_identity WHERE id = 1');
  if (!readKeys.get()) {
    const { publicKey, privateKey } = webPush.generateVAPIDKeys();
    db.prepare('INSERT OR IGNORE INTO chat_push_identity VALUES (1, ?, ?)').run(publicKey, privateKey);
  }
  const keys = readKeys.get();
  const find = db.prepare('SELECT user_id FROM chat_push_devices WHERE endpoint = ?');
  const save = db.prepare(`
    INSERT INTO chat_push_devices (endpoint, user_id, session_hash, subject, subscription)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET
      user_id = excluded.user_id, session_hash = excluded.session_hash, subject = excluded.subject,
      subscription = excluded.subscription
  `);
  const remove = db.prepare('DELETE FROM chat_push_devices WHERE endpoint = ? AND user_id = ?');
  const removeOtherAccount = db.prepare('DELETE FROM chat_push_devices WHERE endpoint = ? AND user_id <> ? AND subscription = ?');
  const removeStale = db.prepare('DELETE FROM chat_push_devices WHERE endpoint = ? AND session_hash = ? AND subscription = ?');
  const removeSession = db.prepare('DELETE FROM chat_push_devices WHERE session_hash = ?');
  const renewSession = db.prepare('UPDATE chat_push_devices SET session_hash = ? WHERE session_hash = ? AND user_id = ?');
  const recipients = db.prepare('SELECT * FROM chat_push_devices WHERE user_id <> ?');
  const coordinators = db.prepare(`
    SELECT chat_push_devices.* FROM chat_push_devices JOIN accounts ON accounts.id = user_id
    WHERE accounts.role = 'coordinator'
  `);
  let closed = false;

  // Envía a cada dispositivo por separado. Elimina la suscripción si el navegador la dio de baja (404 o 410).
  async function send(devices, message, lifetime = chatLifetime) {
    const payload = JSON.stringify(message);
    await Promise.all(devices.map(async (device) => {
      try {
        await deliver(JSON.parse(device.subscription), payload, {
          vapidDetails: { ...keys, subject: device.subject },
          TTL: lifetime,
          timeout: 5000,
        });
      } catch (error) {
        if (closed) return;
        if (error.statusCode === 404 || error.statusCode === 410) {
          removeStale.run(device.endpoint, device.session_hash, device.subscription);
        } else {
          console.warn('No se pudo entregar una notificación de Ministros.', error.statusCode ?? error.code ?? '');
        }
      }
    }));
  }

  return {
    publicKey: keys.publicKey,
    status(endpoint, userId) {
      return find.get(endpoint)?.user_id === userId;
    },
    enable(subscription, userId, token, subject) {
      save.run(subscription.endpoint, userId, sessionHash(token), subject, JSON.stringify(subscription));
    },
    reconcile(subscription, userId) {
      // El navegador conserva la misma suscripción aunque la cuenta de Ministros cambie.
      removeOtherAccount.run(subscription.endpoint, userId, JSON.stringify(subscription));
    },
    disable(endpoint, userId) {
      remove.run(endpoint, userId);
    },
    signOut(token) {
      removeSession.run(sessionHash(token));
    },
    // Mantiene la suscripción del dispositivo cuando la misma persona vuelve a ingresar.
    renewSession(previousToken, token, userId) {
      if (previousToken) renewSession.run(sessionHash(token), sessionHash(previousToken), userId);
    },
    close() {
      closed = true;
    },
    // El ingreso de un miembro solo se anuncia a los coordinadores.
    notifyMember(name, position) {
      return send(coordinators.all(), { type: 'member', name, position });
    },
    notifyEvent({ id, name, location, startsAt }, authorId) {
      return send(recipients.all(authorId), { type: 'event', id, name, location, date: eventDate.format(startsAt) }, newsLifetime);
    },
    notifySong({ id, title, artist }, authorId) {
      return send(recipients.all(authorId), { type: 'song', id, title, artist }, newsLifetime);
    },
    notify({ id, authorId, authorName, body }) {
      return send(recipients.all(authorId), {
        type: 'chat',
        id,
        authorId,
        author: notificationPreview(authorName, 80),
        body: notificationPreview(body, 240),
      });
    },
  };
}
