import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const deriveKey = promisify(scrypt);
const scryptOptions = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
// Un usuario inexistente también pasa por scrypt para evitar distinguirlo por el tiempo de respuesta.
const dummySalt = randomBytes(16).toString('hex');
export const sessionSeconds = 8 * 60 * 60;

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

export function createAuthStore(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('coordinator', 'musician')),
      salt TEXT NOT NULL,
      password_hash TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      account_id TEXT NOT NULL REFERENCES accounts(id),
      expires_at INTEGER NOT NULL
    ) STRICT;
  `);

  const findAccount = db.prepare('SELECT * FROM accounts WHERE id = ?');
  const insertAccount = db.prepare('INSERT INTO accounts VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING');
  const saveSession = db.prepare('INSERT INTO sessions VALUES (?, ?, ?)');
  const findSession = db.prepare(`
    SELECT accounts.id, accounts.name, accounts.role
    FROM sessions JOIN accounts ON accounts.id = sessions.account_id
    WHERE sessions.token_hash = ? AND sessions.expires_at > ?
  `);
  const removeSession = db.prepare('DELETE FROM sessions WHERE token_hash = ?');
  const removeExpired = db.prepare('DELETE FROM sessions WHERE expires_at <= ?');

  return {
    async addAccount({ id, name, role, password }) {
      if (findAccount.get(id)) return false;
      // Cada cuenta tiene su propia sal. SQLite guarda la sal y el resultado de scrypt.
      const salt = randomBytes(16).toString('hex');
      const key = await deriveKey(password, salt, 64, scryptOptions);
      return insertAccount.run(id, name, role, salt, key.toString('hex')).changes > 0;
    },
    async authenticate(id, password) {
      const account = findAccount.get(id);
      const key = await deriveKey(password, account?.salt ?? dummySalt, 64, scryptOptions);
      if (!account || !timingSafeEqual(key, Buffer.from(account.password_hash, 'hex'))) return null;
      return { id: account.id, name: account.name, role: account.role };
    },
    createSession(accountId) {
      const token = randomBytes(32).toString('hex');
      const now = Date.now();
      removeExpired.run(now);
      // El navegador recibe el token original. SQLite guarda un hash para validar la sesión.
      saveSession.run(hashToken(token), accountId, now + sessionSeconds * 1000);
      return token;
    },
    getSession(token) {
      return token ? findSession.get(hashToken(token), Date.now()) : undefined;
    },
    closeSession(token) {
      if (token) removeSession.run(hashToken(token));
    },
  };
}
