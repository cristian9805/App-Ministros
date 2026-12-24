// Cuentas, contraseñas y sesiones. Una cuenta eliminada queda vacía y con fecha en deleted_at para conservar
// la referencia de sus mensajes. invited_members guarda el usuario de ingreso de los miembros del equipo.

import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const deriveKey = promisify(scrypt);
const scryptOptions = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
// Un usuario inexistente también pasa por scrypt para evitar distinguirlo por el tiempo de respuesta.
const dummySalt = randomBytes(16).toString('hex');
// La sesión vence tras ocho horas sin uso. Cada consulta la extiende, como máximo una vez por hora.
export const sessionSeconds = 8 * 60 * 60;
const renewalSeconds = 60 * 60;
// La cuenta que creaban las instalaciones anteriores. Mientras sea administradora, los demás no pueden cambiarla ni eliminarla.
export const primaryAdministratorId = 'cristian';
export const isProtected = ({ id, isAdmin }) => id === primaryAdministratorId && Boolean(isAdmin);
// Reduce el usuario a una sola forma para que mayúsculas y acentos compuestos no creen cuentas distintas.
export function loginKey(name) {
  return name.normalize('NFKC').trim().toLowerCase();
}

export const firstName = (name) => name.trim().split(/\s+/u, 1)[0];

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

// Conserva la referencia de autor de los mensajes ya publicados y revoca el acceso.
export function eraseAccount(db, id) {
  const now = Date.now();
  db.prepare(`UPDATE accounts SET deleted_at = ?, changed_at = ?, is_admin = 0, name = '', salt = '', password_hash = '',
    profile_photo = NULL, musical_position = '' WHERE id = ?`).run(now, now, id);
  db.prepare('DELETE FROM invited_members WHERE account_id = ?').run(id);
  revokeAccountSessions(db, id);
}

// Cierra la sesión en todos los dispositivos y deja de enviarles notificaciones.
export function revokeAccountSessions(db, id) {
  db.prepare('DELETE FROM sessions WHERE account_id = ?').run(id);
  db.prepare('DELETE FROM chat_push_devices WHERE user_id = ?').run(id);
}

// Crea las tablas, añade las columnas que falten en bases anteriores y devuelve las operaciones.
export function createAuthStore(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('coordinator', 'musician')),
      salt TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      musical_position TEXT NOT NULL DEFAULT '',
      changed_at INTEGER NOT NULL DEFAULT 0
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
  const accountColumns = db.prepare('PRAGMA table_info(accounts)').all().map(({ name }) => name);
  if (!accountColumns.includes('is_admin')) {
    db.exec('ALTER TABLE accounts ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0 CHECK (is_admin IN (0, 1))');
    db.prepare("UPDATE accounts SET is_admin = 1, role = 'coordinator' WHERE id = ?").run(primaryAdministratorId);
  }
  if (!accountColumns.includes('deleted_at')) {
    db.exec('ALTER TABLE accounts ADD COLUMN deleted_at INTEGER');
  }
  if (!accountColumns.includes('profile_photo')) {
    db.exec('ALTER TABLE accounts ADD COLUMN profile_photo BLOB');
  }
  if (!accountColumns.includes('musical_position')) {
    accountTransaction(() => {
      db.exec(`
        ALTER TABLE accounts ADD COLUMN musical_position TEXT NOT NULL DEFAULT '';
        UPDATE accounts SET musical_position = COALESCE(
          (SELECT position FROM invited_members WHERE account_id = accounts.id), ''
        );
      `);
    });
  }
  // La fecha del último cambio decide qué versión queda al sincronizar varias PC.
  if (!accountColumns.includes('changed_at')) {
    accountTransaction(() => {
      // Entre dos bases anteriores a este campo prevalece la que tiene más cuentas. Una recién creada queda en cero.
      db.exec(`
        ALTER TABLE accounts ADD COLUMN changed_at INTEGER NOT NULL DEFAULT 0;
        UPDATE accounts SET changed_at = (SELECT count(*) - 1 FROM accounts);
      `);
    });
  }
  // El permiso de administrador incluye las funciones de coordinador.
  db.exec("UPDATE accounts SET role = 'coordinator' WHERE is_admin = 1 AND role <> 'coordinator'");
  if (!db.prepare('PRAGMA table_info(invited_members)').all().some(({ name }) => name === 'login_name')) {
    db.exec('ALTER TABLE invited_members ADD COLUMN login_name TEXT');
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS member_login_name ON invited_members(login_name)');
  // Conserva los perfiles del directorio anterior al retirar los equipos.
  for (const table of ['team_members', 'team_memberships']) {
    if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name = ? AND type = 'table'").get(table)) {
      db.exec(`INSERT OR IGNORE INTO invited_members (account_id)
        SELECT account_id FROM ${table} JOIN accounts ON accounts.id = account_id WHERE accounts.deleted_at IS NULL`);
    }
  }

  const findAccount = db.prepare('SELECT * FROM accounts WHERE id = ?');
  const findAnyAccount = db.prepare('SELECT 1 FROM accounts WHERE deleted_at IS NULL');
  const findLeader = db.prepare('SELECT name FROM accounts WHERE is_admin = 1 AND deleted_at IS NULL ORDER BY rowid LIMIT 1');
  const findNamedAccount = db.prepare(`
    SELECT accounts.* FROM invited_members JOIN accounts ON accounts.id = account_id WHERE login_name = ? AND deleted_at IS NULL
  `);
  const insertAccount = db.prepare(`
    INSERT INTO accounts (id, name, role, salt, password_hash, is_admin, musical_position, changed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING
  `);
  const saveSession = db.prepare('INSERT INTO sessions VALUES (?, ?, ?)');
  const findSession = db.prepare(`
    SELECT accounts.id, accounts.name, accounts.role, accounts.is_admin AS isAdmin,
      sessions.expires_at AS expiresAt
    FROM sessions JOIN accounts ON accounts.id = sessions.account_id
    WHERE sessions.token_hash = ? AND sessions.expires_at > ? AND accounts.deleted_at IS NULL
  `);
  const extendSession = db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?');
  const removeSession = db.prepare('DELETE FROM sessions WHERE token_hash = ?');
  const removeExpired = db.prepare('DELETE FROM sessions WHERE expires_at <= ?');
  const insertMember = db.prepare('INSERT INTO invited_members (account_id, login_name) VALUES (?, ?)');
  const memberLogin = db.prepare('SELECT login_name FROM invited_members WHERE account_id = ?');
  const memberPosition = db.prepare('SELECT musical_position AS position FROM accounts WHERE id = ?');
  const findMember = db.prepare('SELECT 1 FROM invited_members WHERE account_id = ?');
  const findMusician = db.prepare("SELECT 1 FROM accounts WHERE id = ? AND role = 'musician' AND deleted_at IS NULL");
  const listMembers = db.prepare(`
    SELECT accounts.id, accounts.name, accounts.musical_position AS position
    FROM invited_members JOIN accounts ON accounts.id = invited_members.account_id
    WHERE accounts.role = 'musician' AND accounts.deleted_at IS NULL
    ORDER BY accounts.name, accounts.id
  `);
  const listAccounts = db.prepare(`
    SELECT accounts.id, accounts.name, accounts.role, is_admin AS isAdmin,
      COALESCE(login_name, accounts.id) AS username, accounts.musical_position AS position
    FROM accounts LEFT JOIN invited_members ON accounts.id = account_id
    WHERE deleted_at IS NULL ORDER BY accounts.name COLLATE NOCASE, accounts.id
  `);
  const updateAccess = db.prepare('UPDATE accounts SET role = ?, is_admin = ?, changed_at = ? WHERE id = ?');
  const updatePosition = db.prepare('UPDATE accounts SET musical_position = ?, changed_at = ? WHERE id = ? AND deleted_at IS NULL');
  const ensureMember = db.prepare('INSERT OR IGNORE INTO invited_members (account_id) VALUES (?)');
  const updatePassword = db.prepare('UPDATE accounts SET salt = ?, password_hash = ?, changed_at = ? WHERE id = ?');
  const readProfile = db.prepare(`
    SELECT name, COALESCE(login_name, accounts.id) AS username, musical_position AS position, profile_photo AS photo
    FROM accounts LEFT JOIN invited_members ON accounts.id = account_id
    WHERE accounts.id = ? AND deleted_at IS NULL
  `);
  const saveProfilePhoto = db.prepare('UPDATE accounts SET profile_photo = ?, changed_at = ? WHERE id = ? AND deleted_at IS NULL');

  // Devuelve la persona de una sesión vigente y extiende su plazo.
  function getSession(token) {
    if (!token) return undefined;
    const now = Date.now();
    const tokenHash = hashToken(token);
    const session = findSession.get(tokenHash, now);
    if (!session) return undefined;
    const { expiresAt, ...user } = session;
    const renewed = now + sessionSeconds * 1000;
    if (renewed - expiresAt >= renewalSeconds * 1000) extendSession.run(renewed, tokenHash);
    return user;
  }

  function accountTransaction(write) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = write();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  return {
    profile(id) {
      const { photo, ...details } = readProfile.get(id);
      return { ...details, photo: photo ? Buffer.from(photo).toString('base64') : null };
    },
    saveProfilePhoto: (id, photo) => saveProfilePhoto.run(photo, Date.now(), id),
    isMember: (id) => Boolean(findMember.get(id)),
    positionFor: (id) => memberPosition.get(id)?.position ?? '',
    hasMusician: (id) => Boolean(findMusician.get(id)),
    teamMembers: () => listMembers.all(),
    manageableMembers: () => listAccounts.all().map((account) => ({ ...account, isAdmin: Boolean(account.isAdmin) })),
    // Cambia juntos rol, servicio musical y contraseña. Devuelve saved, unauthorized, forbidden o missing.
    // La contraseña se calcula antes de abrir la transacción, que comprueba otra vez los permisos.
    async changeMemberDetails(token, id, { role, isAdmin, position, password }) {
      const accessChanged = role !== undefined || isAdmin !== undefined;
      let credentials;
      if (password !== undefined) {
        const actor = getSession(token);
        if (!actor) return 'unauthorized';
        if (!actor.isAdmin) return 'forbidden';
        const salt = randomBytes(16).toString('hex');
        const key = await deriveKey(password, salt, 64, scryptOptions);
        credentials = [salt, key.toString('hex')];
      }
      return accountTransaction(() => {
        const actor = getSession(token);
        if (!actor) return 'unauthorized';
        if (!actor.isAdmin && (actor.role !== 'coordinator' || isAdmin !== undefined ||
            position !== undefined || credentials)) return 'forbidden';
        const target = findAccount.get(id);
        if (!target || target.deleted_at !== null) return 'missing';
        const locked = isProtected({ id, isAdmin: target.is_admin });
        if (accessChanged && ((target.is_admin && !actor.isAdmin) || locked || id === actor.id)) return 'forbidden';
        if (credentials && locked && actor.id !== id) return 'forbidden';

        if (accessChanged) {
          const admin = isAdmin === undefined ? target.is_admin : Number(isAdmin);
          updateAccess.run(admin ? 'coordinator' : role ?? target.role, admin, Date.now(), id);
          // Una cuenta anterior al registro público también puede pasar a ser músico del equipo.
          ensureMember.run(id);
        }
        if (position !== undefined) updatePosition.run(position, Date.now(), id);
        if (credentials) {
          updatePassword.run(...credentials, Date.now(), id);
          revokeAccountSessions(db, id);
        }
        return 'saved';
      });
    },
    deleteMember(token, id) {
      return accountTransaction(() => {
        const actor = getSession(token);
        if (!actor) return 'unauthorized';
        if (!actor.isAdmin || id === actor.id) return 'forbidden';
        const target = findAccount.get(id);
        if (!target || target.deleted_at !== null) return 'missing';
        if (isProtected({ id, isAdmin: target.is_admin })) return 'forbidden';
        eraseAccount(db, id);
        return 'saved';
      });
    },
    hasAccounts: () => Boolean(findAnyAccount.get()),
    leaderName: () => findLeader.get()?.name ?? 'El coordinador',
    usernameFor: (id) => memberLogin.get(id)?.login_name ?? id,
    // Devuelve null si el usuario ya existe.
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
        // La primera persona que se registra administra la instalación.
        const isAdmin = !findAnyAccount.get();
        const role = isAdmin ? 'coordinator' : 'musician';
        insertAccount.run(id, name, role, salt, key.toString('hex'), Number(isAdmin), position, Date.now());
        insertMember.run(id, username);
        db.exec('COMMIT');
        return { id, name, role, isAdmin };
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    // Crea una cuenta con un ID elegido. Solo lo usan las pruebas y los scripts anteriores al registro público.
    async addAccount({ id, name, role, password }) {
      if (findAccount.get(id)) return false;
      // Cada cuenta tiene su propia sal. SQLite guarda la sal y el resultado de scrypt.
      const salt = randomBytes(16).toString('hex');
      const key = await deriveKey(password, salt, 64, scryptOptions);
      const admin = id === primaryAdministratorId;
      return insertAccount.run(id, name, admin ? 'coordinator' : role, salt, key.toString('hex'), Number(admin), '', 0).changes > 0;
    },
    // Vuelve a leer la cuenta después de scrypt porque pudo cambiar o eliminarse durante el cálculo.
    async authenticate(name, password) {
      const username = loginKey(name);
      const account = findAccount.get(username) ?? findNamedAccount.get(username);
      const key = await deriveKey(password, account?.salt ?? dummySalt, 64, scryptOptions);
      const current = account && findAccount.get(account.id);
      if (!current || current.deleted_at !== null || current.password_hash !== account.password_hash ||
          !timingSafeEqual(key, Buffer.from(account.password_hash, 'hex'))) return null;
      return { id: current.id, name: current.name, role: current.role, isAdmin: current.is_admin };
    },
    createSession(accountId) {
      const token = randomBytes(32).toString('hex');
      const now = Date.now();
      removeExpired.run(now);
      // El navegador recibe el token original. SQLite guarda un hash para validar la sesión.
      saveSession.run(hashToken(token), accountId, now + sessionSeconds * 1000);
      return token;
    },
    getSession,
    closeSession(token) {
      if (token) removeSession.run(hashToken(token));
    },
  };
}
