// Mensajes del chat del equipo. Un mensaje eliminado conserva su fila sin texto para que un reintento no lo publique otra vez.
// Cada persona puede ocultar mensajes o vaciar su historial sin afectar a los demás.
// Con los mensajes temporales activos, los vencidos se borran por completo, también su fila.

import { dayMinutes } from '../../shared/chat-lifetime.js';

const pageSize = 60;
const minuteMs = 60 * 1000;
// Mensajes ya leídos que se muestran antes del primero pendiente.
const contextSize = 8;
// Este identificador está reservado al servidor. Los mensajes normales usan un ID hexadecimal.
const welcomeClientId = 'registration-welcome';
const isWelcome = `client_id = '${welcomeClientId}'`;
const fields = `id, CASE WHEN ${isWelcome} THEN NULL ELSE author_id END AS authorId,
  author_name AS authorName, body, sent_at AS sentAt, edited_at AS editedAt,
  CASE WHEN ${isWelcome} THEN 0 ELSE EXISTS (
    SELECT 1 FROM accounts WHERE accounts.id = group_chat_messages.author_id
      AND deleted_at IS NULL AND profile_photo IS NOT NULL
  ) END AS hasAvatar`;
// Condiciones que comparten las consultas: recibido por la persona y visible para ella.
const incoming = `(author_id <> ? OR ${isWelcome})`;
const visible = `deleted_at IS NULL AND NOT EXISTS (
  SELECT 1 FROM group_chat_hidden_messages
  WHERE account_id = ? AND message_id = group_chat_messages.id
)`;

export function createChatStore(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS group_chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      author_id TEXT NOT NULL REFERENCES accounts(id),
      author_name TEXT NOT NULL,
      client_id TEXT NOT NULL,
      body TEXT NOT NULL,
      sent_at INTEGER NOT NULL,
      edited_at INTEGER,
      deleted_at INTEGER,
      UNIQUE (author_id, client_id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS group_chat_hidden_messages (
      account_id TEXT NOT NULL REFERENCES accounts(id),
      message_id INTEGER NOT NULL REFERENCES group_chat_messages(id),
      PRIMARY KEY (account_id, message_id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS group_chat_history (
      account_id TEXT PRIMARY KEY REFERENCES accounts(id),
      hidden_through INTEGER NOT NULL,
      hidden_until INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE TABLE IF NOT EXISTS chat_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      lifetime_minutes INTEGER NOT NULL
    ) STRICT;
    -- El registro ya fijó el límite del historial al insertar la cuenta.
    -- La bienvenida queda dentro de la misma transacción que crea el perfil.
    CREATE TRIGGER IF NOT EXISTS group_chat_welcome_member
    AFTER INSERT ON invited_members
    WHEN NEW.login_name IS NOT NULL
    BEGIN
      INSERT INTO group_chat_messages (author_id, author_name, client_id, body, sent_at)
      SELECT id, 'Ministros', '${welcomeClientId}',
        '¡Te damos la bienvenida, ' || substr(name, 1, instr(name || ' ', ' ') - 1) ||
        '! Este es el chat del grupo. Todo lo que escribas aquí lo pueden ver todos los miembros.',
        CAST(unixepoch('subsec') * 1000 AS INTEGER)
      FROM accounts WHERE id = NEW.account_id;
    END;
  `);
  const columns = new Set(db.prepare('PRAGMA table_info(group_chat_messages)').all().map(({ name }) => name));
  for (const column of ['edited_at', 'deleted_at']) {
    if (!columns.has(column)) db.exec(`ALTER TABLE group_chat_messages ADD COLUMN ${column} INTEGER`);
  }
  // La primera versión guardaba el plazo en días.
  if (db.prepare('PRAGMA table_info(chat_settings)').all().some(({ name }) => name === 'lifetime_days')) {
    // En una sola transacción: un corte a la mitad dejaría 7 días convertidos en 7 minutos.
    db.exec(`
      BEGIN;
      ALTER TABLE chat_settings RENAME COLUMN lifetime_days TO lifetime_minutes;
      UPDATE chat_settings SET lifetime_minutes = lifetime_minutes * ${dayMinutes};
      COMMIT;
    `);
  }
  // El número de mensaje es propio de esta base. La fecha permite aplicar el mismo límite en otra PC.
  if (!db.prepare('PRAGMA table_info(group_chat_history)').all().some(({ name }) => name === 'hidden_until')) {
    db.exec(`
      ALTER TABLE group_chat_history ADD COLUMN hidden_until INTEGER NOT NULL DEFAULT 0;
      UPDATE group_chat_history SET hidden_until =
        COALESCE((SELECT MAX(sent_at) FROM group_chat_messages WHERE id <= hidden_through), 0);
    `);
  }
  // Captura el límite en la misma transacción que crea la cuenta.
  db.exec(`
    DROP TRIGGER IF EXISTS group_chat_start_at_registration;
    CREATE TRIGGER group_chat_start_at_registration
    AFTER INSERT ON accounts
    BEGIN
      INSERT INTO group_chat_history (account_id, hidden_through, hidden_until)
      SELECT NEW.id, COALESCE(MAX(id), 0), COALESCE(MAX(sent_at), 0) FROM group_chat_messages;
    END;
  `);
  const latest = db.prepare(`SELECT ${fields} FROM group_chat_messages WHERE id > ? AND ${visible} ORDER BY id DESC LIMIT ?`);
  const latestIncoming = db.prepare(`SELECT id FROM group_chat_messages WHERE id > ? AND ${visible} AND ${incoming} ORDER BY id DESC LIMIT 1`);
  const findHistory = db.prepare('SELECT hidden_through FROM group_chat_history WHERE account_id = ?');
  const updateHistory = db.prepare(`
    INSERT INTO group_chat_history (account_id, hidden_through, hidden_until)
    SELECT ?, COALESCE(MAX(id), 0), COALESCE(MAX(sent_at), 0) FROM group_chat_messages WHERE true
    ON CONFLICT(account_id) DO UPDATE SET hidden_through = MAX(hidden_through, excluded.hidden_through),
      hidden_until = MAX(hidden_until, excluded.hidden_until)
    RETURNING hidden_through
  `);
  const unread = db.prepare(`
    SELECT count(*) AS count, min(id) AS firstId FROM group_chat_messages WHERE id > ? AND ${visible} AND ${incoming}
  `);
  const older = db.prepare(`SELECT ${fields} FROM group_chat_messages WHERE id > ? AND id < ? AND ${visible} ORDER BY id DESC LIMIT ?`);
  const newer = db.prepare(`SELECT ${fields} FROM group_chat_messages WHERE id > ? AND ${visible} ORDER BY id LIMIT ?`);
  const find = db.prepare(`SELECT ${fields} FROM group_chat_messages WHERE author_id = ? AND client_id = ? AND ${visible}`);
  const findVisible = db.prepare(`SELECT CASE WHEN ${isWelcome} THEN NULL ELSE author_id END AS authorId
    FROM group_chat_messages WHERE id = ? AND id > ? AND ${visible}`);
  const hide = db.prepare(`INSERT OR IGNORE INTO group_chat_hidden_messages (account_id, message_id)
    SELECT ?, id FROM group_chat_messages WHERE id = ? AND deleted_at IS NULL`);
  const edit = db.prepare(`UPDATE group_chat_messages SET body = ?, edited_at = ?
    WHERE id = ? AND author_id = ? AND NOT (${isWelcome}) AND deleted_at IS NULL`);
  const remove = db.prepare(`UPDATE group_chat_messages SET body = '', deleted_at = ?
    WHERE id = ? AND author_id = ? AND NOT (${isWelcome}) AND deleted_at IS NULL`);
  const removeAny = db.prepare("UPDATE group_chat_messages SET body = '', deleted_at = ? WHERE id = ? AND deleted_at IS NULL");
  const removeAll = db.prepare("UPDATE group_chat_messages SET body = '', deleted_at = ? WHERE deleted_at IS NULL");
  const findLifetime = db.prepare('SELECT lifetime_minutes AS minutes FROM chat_settings WHERE id = 1');
  const saveLifetime = db.prepare(`INSERT INTO chat_settings (id, lifetime_minutes) VALUES (1, ?)
    ON CONFLICT(id) DO UPDATE SET lifetime_minutes = excluded.lifetime_minutes`);
  const deleteExpiredHidden = db.prepare(`DELETE FROM group_chat_hidden_messages
    WHERE message_id IN (SELECT id FROM group_chat_messages WHERE sent_at < ?)`);
  const findExpired = db.prepare('SELECT 1 FROM group_chat_messages WHERE sent_at < ? LIMIT 1');
  const deleteExpired = db.prepare('DELETE FROM group_chat_messages WHERE sent_at < ?');
  const findAvatar = db.prepare(`
    SELECT profile_photo AS photo FROM accounts WHERE id = ? AND deleted_at IS NULL
      AND EXISTS (SELECT 1 FROM group_chat_messages WHERE author_id = accounts.id AND NOT (${isWelcome}))
  `);
  const insert = db.prepare(`
    INSERT INTO group_chat_messages (author_id, author_name, client_id, body, sent_at)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT(author_id, client_id) DO NOTHING RETURNING ${fields}
  `);

  const lifetimeMinutes = () => findLifetime.get()?.minutes ?? 0;
  // Los mensajes anteriores a esta fecha ya vencieron.
  const expiryLimit = () => lifetimeMinutes() && Date.now() - lifetimeMinutes() * minuteMs;
  const hiddenThrough = (userId) => findHistory.get(userId)?.hidden_through ?? 0;

  // Una página de mensajes, del más antiguo al más reciente: los últimos, los anteriores a uno o los posteriores.
  function list(userId, floor, { before, after }) {
    const rows = after !== undefined ? newer.all(Math.max(floor, after), userId, pageSize + 1)
      : before !== undefined ? older.all(floor, before, userId, pageSize + 1) : latest.all(floor, userId, pageSize + 1);
    const messages = rows.slice(0, pageSize);
    if (after === undefined) messages.reverse();
    return { messages, hasMore: rows.length > pageSize };
  }

  return {
    avatar: (authorId) => findAvatar.get(authorId)?.photo,
    hiddenThrough,
    welcomeMessage: (userId) => find.get(userId, welcomeClientId, userId),
    clear: (userId) => updateHistory.get(userId).hidden_through,
    latestIncomingId: (userId) => latestIncoming.get(hiddenThrough(userId), userId, userId)?.id ?? 0,
    unreadCount: (userId, readId) => unread.get(Math.max(hiddenThrough(userId), readId), userId, userId).count,
    list: (userId, cursor) => list(userId, hiddenThrough(userId), cursor),
    // Primera lectura al entrar al chat. Empieza en lo pendiente o, si no hay nada, en los últimos mensajes.
    open(userId, readId) {
      const floor = hiddenThrough(userId);
      const { firstId, count } = unread.get(Math.max(floor, readId), userId, userId);
      if (firstId !== null) {
        const page = list(userId, floor, { after: firstId - 1 });
        const context = older.all(floor, firstId, userId, contextSize + 1);
        const messages = [...context.slice(0, contextSize).reverse(), ...page.messages];
        return { ...page, messages, firstUnreadId: firstId, unreadCount: count, hasOlder: context.length > contextSize };
      }
      const { messages, hasMore } = list(userId, floor, {});
      return { messages, hasMore: false, firstUnreadId: null, unreadCount: 0, hasOlder: hasMore };
    },
    // clientId identifica cada envío, de modo que un reintento devuelve el mensaje ya guardado.
    send(user, clientId, body) {
      const message = insert.get(user.id, user.name, clientId, body, Date.now());
      if (message) return { message, created: true };
      const previous = find.get(user.id, clientId, user.id);
      return { message: previous && previous.id > hiddenThrough(user.id) ? previous : null, created: false };
    },
    // Vacía el chat para todo el equipo.
    clearAll() { removeAll.run(Date.now()); },
    // Duración de los mensajes temporales, en minutos. 0 si están desactivados.
    lifetimeMinutes,
    setLifetimeMinutes(minutes) { saveLifetime.run(minutes); },
    hasExpired: () => Boolean(findExpired.get(expiryLimit())),
    // Devuelve true si se borró algún mensaje. El sincronizador borra después sus documentos de Firebase.
    removeExpired() {
      const limit = expiryLimit();
      if (!limit) return false;
      db.exec('BEGIN IMMEDIATE');
      try {
        // Las referencias de quienes los ocultaron van primero.
        deleteExpiredHidden.run(limit);
        const { changes } = deleteExpired.run(limit);
        db.exec('COMMIT');
        return changes > 0;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    // Un administrador puede eliminar cualquier mensaje, incluidas las bienvenidas.
    change({ id: userId, isAdmin }, id, action, body) {
      const current = findVisible.get(id, hiddenThrough(userId), userId);
      if (!current) return 'missing';
      if (action === 'hide') return hide.run(userId, id).changes ? 'saved' : 'missing';
      if (action === 'delete' && isAdmin) return removeAny.run(Date.now(), id).changes ? 'saved' : 'missing';
      if (current.authorId !== userId) return 'forbidden';
      const result = action === 'edit' ? edit.run(body, Date.now(), id, userId) : remove.run(Date.now(), id, userId);
      return result.changes ? 'saved' : 'missing';
    },
  };
}
