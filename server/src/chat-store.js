const pageSize = 60;
const fields = 'id, author_id AS authorId, author_name AS authorName, body, sent_at AS sentAt';

export function createChatStore(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS group_chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      author_id TEXT NOT NULL REFERENCES accounts(id),
      author_name TEXT NOT NULL,
      client_id TEXT NOT NULL,
      body TEXT NOT NULL,
      sent_at INTEGER NOT NULL,
      UNIQUE (author_id, client_id)
    ) STRICT;
  `);
  const latest = db.prepare(`SELECT ${fields} FROM group_chat_messages ORDER BY id DESC LIMIT ?`);
  const older = db.prepare(`SELECT ${fields} FROM group_chat_messages WHERE id < ? ORDER BY id DESC LIMIT ?`);
  const newer = db.prepare(`SELECT ${fields} FROM group_chat_messages WHERE id > ? ORDER BY id LIMIT ?`);
  const find = db.prepare(`SELECT ${fields} FROM group_chat_messages WHERE author_id = ? AND client_id = ?`);
  const insert = db.prepare(`
    INSERT INTO group_chat_messages (author_id, author_name, client_id, body, sent_at)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT(author_id, client_id) DO NOTHING RETURNING ${fields}
  `);

  return {
    list({ before, after }) {
      const rows = after !== undefined ? newer.all(after, pageSize + 1)
        : before !== undefined ? older.all(before, pageSize + 1) : latest.all(pageSize + 1);
      const messages = rows.slice(0, pageSize);
      if (after === undefined) messages.reverse();
      return { messages, hasMore: rows.length > pageSize };
    },
    send(user, clientId, body) {
      const message = insert.get(user.id, user.name, clientId, body, Date.now());
      return { message: message ?? find.get(user.id, clientId), created: Boolean(message) };
    },
  };
}
