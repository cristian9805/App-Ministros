import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const deriveKey = promisify(scrypt);
const scryptOptions = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
// Un usuario inexistente también pasa por scrypt para evitar distinguirlo por el tiempo de respuesta.
const dummySalt = randomBytes(16).toString('hex');
export const sessionSeconds = 8 * 60 * 60;
function loginKey(name) {
  return name.normalize('NFKC').trim().toLowerCase();
}

export const firstName = (name) => name.trim().split(/\s+/u, 1)[0];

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
    CREATE TABLE IF NOT EXISTS invited_members (
      account_id TEXT PRIMARY KEY REFERENCES accounts(id),
      position TEXT NOT NULL DEFAULT '',
      login_name TEXT
    ) STRICT;
  `);
  if (!db.prepare('PRAGMA table_info(invited_members)').all().some(({ name }) => name === 'login_name')) {
    db.exec('ALTER TABLE invited_members ADD COLUMN login_name TEXT');
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS member_login_name ON invited_members(login_name)');
  // Conserva los perfiles del directorio anterior al retirar los equipos.
  for (const table of ['team_members', 'team_memberships']) {
    if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name = ? AND type = 'table'").get(table)) {
      db.exec('INSERT OR IGNORE INTO invited_members (account_id) SELECT account_id FROM ' + table);
    }
  }

  const findAccount = db.prepare('SELECT * FROM accounts WHERE id = ?');
  const findNamedAccount = db.prepare(`
    SELECT accounts.* FROM invited_members JOIN accounts ON accounts.id = account_id WHERE login_name = ?
  `);
  const insertAccount = db.prepare('INSERT INTO accounts VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING');
  const saveSession = db.prepare('INSERT INTO sessions VALUES (?, ?, ?)');
  const findSession = db.prepare(`
    SELECT accounts.id, accounts.name, accounts.role
    FROM sessions JOIN accounts ON accounts.id = sessions.account_id
    WHERE sessions.token_hash = ? AND sessions.expires_at > ?
  `);
  const removeSession = db.prepare('DELETE FROM sessions WHERE token_hash = ?');
  const removeExpired = db.prepare('DELETE FROM sessions WHERE expires_at <= ?');
  const insertMember = db.prepare('INSERT INTO invited_members (account_id, position, login_name) VALUES (?, ?, ?)');
  const memberLogin = db.prepare('SELECT login_name FROM invited_members WHERE account_id = ?');
  const findMember = db.prepare('SELECT 1 FROM invited_members WHERE account_id = ?');
  const listMembers = db.prepare(`
    SELECT accounts.id, accounts.name, invited_members.position
    FROM invited_members JOIN accounts ON accounts.id = invited_members.account_id
    ORDER BY accounts.name, accounts.id
  `);

  return {
    isMember: (id) => Boolean(findMember.get(id)),
    teamMembers: () => listMembers.all(),
    usernameFor: (id) => memberLogin.get(id)?.login_name ?? id,
    async registerMember({ name, username, position, password }) {
      username = loginKey(username);
      const salt = randomBytes(16).toString('hex');
      const key = await deriveKey(password, salt, 64, scryptOptions);
      db.exec('BEGIN IMMEDIATE');
      try {
        if (findAccount.get(username) || findNamedAccount.get(username)) {
          db.exec('COMMIT');
          return null;
        }
        const id = randomUUID();
        insertAccount.run(id, name, 'musician', salt, key.toString('hex'));
        insertMember.run(id, position, username);
        db.exec('COMMIT');
        return { id, name, role: 'musician' };
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    async addAccount({ id, name, role, password }) {
      if (findAccount.get(id)) return false;
      // Cada cuenta tiene su propia sal. SQLite guarda la sal y el resultado de scrypt.
      const salt = randomBytes(16).toString('hex');
      const key = await deriveKey(password, salt, 64, scryptOptions);
      return insertAccount.run(id, name, role, salt, key.toString('hex')).changes > 0;
    },
    async authenticate(name, password) {
      const username = loginKey(name);
      const account = findAccount.get(username) ?? findNamedAccount.get(username);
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
