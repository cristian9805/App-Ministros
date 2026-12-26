// Cuentas, mensajes, eventos y ajustes en Firestore. cloud-sync.js explica el contrato de cada colección.

import { randomUUID } from 'node:crypto';
import { dayMinutes, isChatLifetime } from '../../shared/chat-lifetime.js';
import { maxCountdownSeconds, minCountdownSeconds } from '../../shared/projection-countdown.js';
import { parseSongHighlight } from '../../shared/song-highlight.js';
import { eraseAccount, loginKey, revokeAccountSessions } from './auth-store.js';
import { copyTitle } from './song-sync.js';

const isText = (value, limit) => typeof value === 'string' && value.length <= limit;
const isTime = (value) => Number.isSafeInteger(value) && value >= 0;
const isOptionalTime = (value) => value === null || isTime(value);
const isImage = (value, limit) => value === null || (isText(value, limit) && /^[A-Za-z0-9+/]+={0,2}$/u.test(value));
const toBase64 = (image) => image ? Buffer.from(image).toString('base64') : null;
const fromBase64 = (image) => image === null ? null : Buffer.from(image, 'base64');

function check(valid) {
  if (!valid) throw new Error('Los datos no tienen el formato esperado.');
}

// Las sesiones abiertas y las suscripciones de notificaciones pertenecen a cada PC y no se comparten.
function accountCollection(db) {
  const fields = `accounts.id, name, role, is_admin AS isAdmin, salt, password_hash AS passwordHash,
    musical_position AS position, login_name AS loginName, invited_members.account_id IS NOT NULL AS isMember,
    profile_photo AS photo, changed_at AS changedAt,
    COALESCE((SELECT hidden_until FROM group_chat_history WHERE account_id = accounts.id), 0) AS chatHiddenUntil
    FROM accounts LEFT JOIN invited_members ON invited_members.account_id = accounts.id
    WHERE deleted_at IS NULL`;
  const list = db.prepare(`SELECT ${fields} ORDER BY accounts.id`);
  const find = db.prepare(`SELECT ${fields} AND accounts.id = ?`);
  const save = db.prepare(`
    INSERT INTO accounts (id, name, role, salt, password_hash, is_admin, musical_position, profile_photo, changed_at)
    VALUES (:id, :name, :role, :salt, :passwordHash, :isAdmin, :position, :photo, :changedAt)
    ON CONFLICT(id) DO UPDATE SET name = excluded.name, role = excluded.role, salt = excluded.salt,
      password_hash = excluded.password_hash, is_admin = excluded.is_admin, musical_position = excluded.musical_position,
      profile_photo = excluded.profile_photo, deleted_at = NULL, changed_at = excluded.changed_at
  `);
  // El usuario se escribe aparte: insertarlo junto al miembro crearía otro mensaje de bienvenida.
  const addMember = db.prepare('INSERT OR IGNORE INTO invited_members (account_id) VALUES (?)');
  const removeMember = db.prepare('DELETE FROM invited_members WHERE account_id = ?');
  const setLogin = db.prepare('UPDATE invited_members SET login_name = ? WHERE account_id = ?');
  const findLogin = db.prepare('SELECT account_id AS id FROM invited_members WHERE login_name = ?');
  const touch = db.prepare('UPDATE accounts SET changed_at = ? WHERE id = ?');
  const showHistory = db.prepare(`INSERT INTO group_chat_history (account_id, hidden_through) VALUES (?, 0)
    ON CONFLICT(account_id) DO UPDATE SET hidden_through = 0, hidden_until = 0`);
  const hideUntil = db.prepare(`INSERT INTO group_chat_history (account_id, hidden_through, hidden_until) VALUES (?, 0, ?)
    ON CONFLICT(account_id) DO UPDATE SET hidden_until = excluded.hidden_until`);
  const hideMessages = db.prepare(`INSERT OR IGNORE INTO group_chat_hidden_messages (account_id, message_id)
    SELECT ?, id FROM group_chat_messages WHERE sent_at <= ?`);

  function fromRow({ id, photo, isAdmin, isMember, ...data }) {
    return { id, data: { ...data, isAdmin: Boolean(isAdmin), isMember: Boolean(isMember), photo: toBase64(photo) } };
  }

  // Dos personas pudieron elegir el mismo usuario en PC distintas. La cuenta que ya estaba en la nube lo conserva.
  function releaseLogin(login, id) {
    const owner = findLogin.get(login);
    if (!owner || owner.id === id) return;
    let number = 2;
    while (findLogin.get(`${login}-${number}`)) number++;
    setLogin.run(`${login}-${number}`, owner.id);
    touch.run(Date.now(), owner.id);
    console.log(`El usuario ${login} estaba repetido. La cuenta de esta PC ahora es ${login}-${number}.`);
  }

  return {
    name: 'usuarios',
    fields: ['name', 'role', 'isAdmin', 'salt', 'passwordHash', 'position', 'loginName', 'isMember', 'photo',
      'changedAt', 'chatHiddenUntil'],
    list: () => list.all().map(fromRow),
    get(id) {
      const row = find.get(id);
      return row && fromRow(row).data;
    },
    read({ id, data }) {
      const { name, role, isAdmin, salt, passwordHash, position, loginName, isMember, photo, changedAt, chatHiddenUntil } = data;
      check(/^[a-z0-9-]{1,80}$/iu.test(id) && isText(name, 80) && ['coordinator', 'musician'].includes(role) &&
        typeof isAdmin === 'boolean' && typeof isMember === 'boolean' && isText(position, 80) &&
        (loginName === null || (isText(loginName, 64) && loginName && loginKey(loginName) === loginName)) &&
        isImage(photo, 64 * 1024) && isTime(changedAt) && isTime(chatHiddenUntil) &&
        /^[a-f0-9]{32}$/u.test(salt) && /^[a-f0-9]{128}$/u.test(passwordHash));
      return { name, role, isAdmin, salt, passwordHash, position, loginName, isMember, photo, changedAt, chatHiddenUntil };
    },
    merge({ local, incoming }) {
      const latest = local.changedAt > incoming.changedAt ? local : incoming;
      return { ...latest, chatHiddenUntil: Math.max(local.chatHiddenUntil, incoming.chatHiddenUntil) };
    },
    write(id, { loginName, isMember, photo, isAdmin, role, chatHiddenUntil, ...account }) {
      const previous = find.get(id);
      // Si en la consola solo se cambió isAdmin, el rol se completa aquí y se corrige en la nube.
      save.run({ id, ...account, role: isAdmin ? 'coordinator' : role, isAdmin: Number(isAdmin), photo: fromBase64(photo) });
      if (isMember) {
        if (loginName) releaseLogin(loginName, id);
        addMember.run(id);
        setLogin.run(loginName, id);
      } else removeMember.run(id);
      // Al insertar la cuenta se oculta todo el chat de esta PC. El límite correcto viene de la nube.
      if (!previous) showHistory.run(id);
      if (chatHiddenUntil > (previous?.chatHiddenUntil ?? 0)) {
        hideUntil.run(id, chatHiddenUntil);
        hideMessages.run(id, chatHiddenUntil);
      }
      if (previous && previous.passwordHash !== account.passwordHash) revokeAccountSessions(db, id);
    },
    remove: (id) => eraseAccount(db, id),
    // Sin cuentas nadie podría entrar.
    recover: true,
  };
}

function messageCollection(db) {
  // El número de mensaje es propio de cada PC. En la nube lo identifican el autor y el envío.
  const fields = `author_id || '_' || client_id AS id, author_id AS authorId, author_name AS authorName, client_id AS clientId,
    body, sent_at AS sentAt, edited_at AS editedAt, (
      SELECT json_group_array(account_id) FROM (
        SELECT hidden.account_id FROM group_chat_hidden_messages AS hidden
        LEFT JOIN group_chat_history AS history ON history.account_id = hidden.account_id
        WHERE message_id = group_chat_messages.id AND COALESCE(hidden_until, 0) < sent_at ORDER BY hidden.account_id
      )
    ) AS hiddenFor FROM group_chat_messages WHERE deleted_at IS NULL`;
  const list = db.prepare(`SELECT ${fields} ORDER BY group_chat_messages.id`);
  const find = db.prepare(`SELECT ${fields} AND author_id = ? AND client_id = ?`);
  // Los mensajes de una cuenta eliminada siguen en el chat y necesitan la referencia de su autor.
  const keepAuthor = db.prepare(`INSERT OR IGNORE INTO accounts (id, name, role, salt, password_hash, deleted_at)
    VALUES (?, '', 'musician', '', '', ?)`);
  const save = db.prepare(`
    INSERT INTO group_chat_messages (author_id, author_name, client_id, body, sent_at, edited_at)
    VALUES (:authorId, :authorName, :clientId, :body, :sentAt, :editedAt)
    ON CONFLICT(author_id, client_id) DO UPDATE SET body = excluded.body, edited_at = excluded.edited_at, deleted_at = NULL
    RETURNING id
  `);
  const hide = db.prepare(`INSERT OR IGNORE INTO group_chat_hidden_messages (account_id, message_id)
    SELECT id, :message FROM accounts WHERE id IN (SELECT value FROM json_each(:accounts))
      OR id IN (SELECT account_id FROM group_chat_history WHERE hidden_until >= :sentAt)`);
  const remove = db.prepare(`UPDATE group_chat_messages SET body = '', deleted_at = ?
    WHERE author_id = ? AND client_id = ? AND deleted_at IS NULL`);
  const fromRow = ({ id, hiddenFor, ...data }) => ({ id, data: { ...data, hiddenFor: JSON.parse(hiddenFor) } });
  function splitId(id) {
    const separator = id.lastIndexOf('_');
    return [id.slice(0, separator), id.slice(separator + 1)];
  }

  return {
    name: 'mensajes',
    fields: ['authorId', 'authorName', 'clientId', 'body', 'sentAt', 'editedAt', 'hiddenFor'],
    compare: (first, second) => first.data.sentAt - second.data.sentAt,
    list: () => list.all().map(fromRow),
    get(id) {
      const row = find.get(...splitId(id));
      return row && fromRow(row).data;
    },
    read({ id, data }) {
      const { authorId, authorName, clientId, body, sentAt, editedAt, hiddenFor } = data;
      check(isText(authorId, 80) && isText(clientId, 64) && /^[a-z0-9-]+$/u.test(clientId) && id === `${authorId}_${clientId}` &&
        isText(authorName, 80) && isText(body, 2000) && isTime(sentAt) && isOptionalTime(editedAt) &&
        Array.isArray(hiddenFor) && hiddenFor.every((account) => isText(account, 80)));
      return { authorId, authorName, clientId, body, sentAt, editedAt, hiddenFor };
    },
    merge({ local, incoming }) {
      const latest = local.editedAt > incoming.editedAt ? local : incoming;
      return { ...latest, hiddenFor: [...new Set([...local.hiddenFor, ...incoming.hiddenFor])].sort() };
    },
    write(id, { hiddenFor, ...message }) {
      keepAuthor.run(message.authorId, message.sentAt);
      const { id: number } = save.get(message);
      hide.run({ message: number, accounts: JSON.stringify(hiddenFor), sentAt: message.sentAt });
    },
    remove(id) { remove.run(Date.now(), ...splitId(id)); },
  };
}

function eventCollection(db) {
  const fields = `id, name, location, starts_at AS startsAt, reminder_minutes AS reminderMinutes,
    CASE WHEN cover_thumbnail IS NULL THEN cover_type ELSE 'image/jpeg' END AS coverType,
    COALESCE(cover_thumbnail, cover) AS cover FROM calendar_events`;
  const list = db.prepare(`SELECT ${fields} ORDER BY id`);
  const find = db.prepare(`SELECT ${fields} WHERE id = ?`);
  const save = db.prepare(`
    INSERT INTO calendar_events (id, name, location, starts_at, participant_ids, reminder_minutes, cover_type, cover)
    VALUES (:id, :name, :location, :startsAt, '[]', :reminderMinutes, :coverType, :cover)
    ON CONFLICT(id) DO UPDATE SET name = excluded.name, location = excluded.location, starts_at = excluded.starts_at,
      reminder_minutes = excluded.reminder_minutes, cover_type = excluded.cover_type, cover = excluded.cover,
      cover_thumbnail = NULL, revision = revision + 1
  `);
  const remove = db.prepare('DELETE FROM calendar_events WHERE id = ?');

  const fromRow = ({ id, reminderMinutes, cover, ...data }) =>
    ({ id, data: { ...data, reminderMinutes: JSON.parse(reminderMinutes), cover: toBase64(cover) } });
  function write(id, { reminderMinutes, cover, ...event }) {
    save.run({ id, ...event, reminderMinutes: JSON.stringify(reminderMinutes), cover: fromBase64(cover) });
  }

  return {
    name: 'eventos',
    fields: ['name', 'location', 'startsAt', 'reminderMinutes', 'coverType', 'cover'],
    list: () => list.all().map(fromRow),
    get(id) {
      const row = find.get(id);
      return row && fromRow(row).data;
    },
    read({ id, data }) {
      const { name, location, startsAt, reminderMinutes, coverType, cover } = data;
      check(/^[a-f0-9-]{36}$/u.test(id) && isText(name, 120) && name && isText(location, 180) && isTime(startsAt) &&
        Array.isArray(reminderMinutes) && reminderMinutes.every(isTime) && isImage(cover, 256 * 1024) &&
        (cover === null ? coverType === null : ['image/png', 'image/jpeg', 'image/webp'].includes(coverType)));
      return { name, location, startsAt, reminderMinutes, coverType, cover };
    },
    merge({ local, incoming }) {
      write(randomUUID(), { ...local, name: copyTitle(local.name) });
      return incoming;
    },
    write,
    remove(id) { remove.run(id); },
  };
}

function settingsCollection(db) {
  // Cada ajuste tiene su documento, para que cambiar uno no reemplace el otro.
  const settings = {
    general: {
      find: db.prepare('SELECT countdown_seconds AS countdownSeconds FROM projection_settings WHERE id = 1'),
      save: db.prepare(`INSERT INTO projection_settings (id, countdown_seconds) VALUES (1, :countdownSeconds)
        ON CONFLICT(id) DO UPDATE SET countdown_seconds = excluded.countdown_seconds`),
      read({ countdownSeconds }) {
        check(Number.isInteger(countdownSeconds) &&
          countdownSeconds >= minCountdownSeconds && countdownSeconds <= maxCountdownSeconds);
        return { countdownSeconds };
      },
    },
    'partes-de-cancion': {
      find: db.prepare('SELECT enabled AS songParts FROM song_part_settings WHERE id = 1'),
      save: db.prepare(`INSERT INTO song_part_settings (id, enabled) VALUES (1, :songParts)
        ON CONFLICT(id) DO UPDATE SET enabled = excluded.enabled`),
      read({ songParts }) {
        check(songParts === 0 || songParts === 1);
        return { songParts };
      },
    },
    'resaltado-de-partes': {
      find: db.prepare('SELECT style AS songHighlight FROM song_highlight_settings WHERE id = 1'),
      save: db.prepare(`INSERT INTO song_highlight_settings (id, style) VALUES (1, :songHighlight)
        ON CONFLICT(id) DO UPDATE SET style = excluded.style`),
      read({ songHighlight }) {
        const highlight = parseSongHighlight(songHighlight);
        check(highlight);
        return { songHighlight: JSON.stringify(highlight) };
      },
    },
    'mensajes-temporales': {
      find: db.prepare('SELECT lifetime_minutes AS lifetimeMinutes FROM chat_settings WHERE id = 1'),
      save: db.prepare(`INSERT INTO chat_settings (id, lifetime_minutes) VALUES (1, :lifetimeMinutes)
        ON CONFLICT(id) DO UPDATE SET lifetime_minutes = excluded.lifetime_minutes`),
      // La primera versión guardaba el plazo en días.
      read({ lifetimeDays, lifetimeMinutes = lifetimeDays * dayMinutes }) {
        check(isChatLifetime(lifetimeMinutes));
        return { lifetimeMinutes };
      },
    },
  };

  return {
    name: 'ajustes',
    fields: ['countdownSeconds', 'lifetimeMinutes', 'songParts', 'songHighlight'],
    refresh: true,
    list: () => Object.entries(settings).flatMap(([id, { find }]) => {
      const data = find.get();
      return data ? [{ id, data }] : [];
    }),
    get: (id) => settings[id].find.get(),
    read({ id, data }) {
      check(Object.hasOwn(settings, id));
      return settings[id].read(data);
    },
    merge: ({ incoming }) => incoming,
    write: (id, data) => { settings[id].save.run(data); },
  };
}

// Las tablas pertenecen a cada store. Los mensajes van después de las cuentas de sus autores.
export function teamCollections(db) {
  return [accountCollection(db), messageCollection(db), eventCollection(db), settingsCollection(db)];
}
