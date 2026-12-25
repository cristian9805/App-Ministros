// Cliente de Firestore por su API REST, sin paquetes adicionales. Firma sus credenciales con la llave de servicio.

import { createSign } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// La llave puede estar en la carpeta del proyecto, donde Git la ignora, o junto a ella.
// Windows puede ocultar una segunda extensión .json.
const keyFiles = ['../../', '../../../'].flatMap((folder) => ['firebase-key.json', 'firebase-key.json.json']
  .map((name) => fileURLToPath(new URL(folder + name, import.meta.url))));
const firestoreOrigin = 'https://firestore.googleapis.com';
const scope = 'https://www.googleapis.com/auth/datastore';
const requestTimeout = 60_000;

// kind: 'conflict' si el documento cambió en la nube, 'setup' si hay que corregir la configuración.
export class FirestoreError extends Error {
  constructor(message, kind) {
    super(message);
    this.kind = kind;
  }
}

export function readFirebaseKey(files = keyFiles) {
  const file = files.find(existsSync);
  if (!file) return null;
  try {
    const key = JSON.parse(readFileSync(file, 'utf8'));
    if (['project_id', 'client_email', 'private_key', 'token_uri'].every((field) => typeof key[field] === 'string')) return key;
  } catch { /* El mensaje siguiente también cubre un archivo que no es JSON. */ }
  throw new FirestoreError(`${file} no es una llave de cuenta de servicio de Firebase. Genérala de nuevo en Configuración del proyecto > Cuentas de servicio.`, 'setup');
}

function encode(value) {
  if (value === null) return { nullValue: null };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(encode) } };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') return { integerValue: String(value) };
  return { stringValue: value };
}

function decode(value) {
  if (value.arrayValue) return (value.arrayValue.values ?? []).map(decode);
  if (value.integerValue !== undefined) return Number(value.integerValue);
  return value.stringValue ?? value.booleanValue ?? value.doubleValue ?? value.timestampValue ?? null;
}

function decodeDocument({ name, fields = {}, createTime, updateTime }) {
  const { updatedAt, ...data } = Object.fromEntries(Object.entries(fields).map(([field, value]) => [field, decode(value)]));
  return { id: name.slice(name.lastIndexOf('/') + 1), data, updatedAt, createdAt: createTime, version: updateTime };
}

// Cliente mínimo de la API REST de Firestore. La cuenta de servicio se usa solo en el servidor.
export function createFirestore(key, { origin = firestoreOrigin } = {}) {
  const documents = `projects/${key.project_id}/databases/(default)/documents`;
  const closing = new AbortController();
  let token;

  function send(url, options) {
    return fetch(url, { ...options, signal: AbortSignal.any([closing.signal, AbortSignal.timeout(requestTimeout)]) });
  }

  async function accessToken() {
    if (token?.expiresAt > Date.now()) return token.value;
    const now = Math.floor(Date.now() / 1000);
    const unsigned = [
      { alg: 'RS256', typ: 'JWT' },
      { iss: key.client_email, scope, aud: key.token_uri, iat: now, exp: now + 3600 },
    ].map((part) => Buffer.from(JSON.stringify(part)).toString('base64url')).join('.');
    const signature = createSign('RSA-SHA256').update(unsigned).sign(key.private_key, 'base64url');
    const response = await send(key.token_uri, {
      method: 'POST',
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}` }),
    });
    if (response.status === 400 || response.status === 401) {
      throw new FirestoreError('Firebase rechazó la llave. Revisa la hora de esta PC o genera una llave nueva.', 'setup');
    }
    if (!response.ok) throw new FirestoreError(`Google respondió ${response.status} al iniciar sesión.`);
    const { access_token: value, expires_in: seconds } = await response.json();
    // Se renueva un minuto antes de vencer.
    token = { value, expiresAt: Date.now() + (seconds - 60) * 1000 };
    return value;
  }

  async function request(path, body) {
    const response = await send(`${origin}/v1/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    const result = await response.json().catch(() => null);
    if (response.ok) return result;
    const { status, message = `Firestore respondió ${response.status}.` } = (Array.isArray(result) ? result[0] : result)?.error ?? {};
    if (response.status === 401) token = undefined;
    if (response.status === 403) {
      throw new FirestoreError(`Firebase no permite el acceso. Revisa que Firestore esté creado y que la llave sea de ese proyecto. ${message}`, 'setup');
    }
    throw Object.assign(new FirestoreError(message), { status: status ?? response.status });
  }

  async function commit(write) {
    try {
      const { writeResults } = await request(`${documents}:commit`, { writes: [write] });
      return writeResults[0];
    } catch (error) {
      if (['FAILED_PRECONDITION', 'ALREADY_EXISTS', 'NOT_FOUND', 'ABORTED'].includes(error.status)) error.kind = 'conflict';
      throw error;
    }
  }

  return {
    project: key.project_id,
    async get(path) {
      try {
        return decodeDocument(await request(`${documents}/${path}`));
      } catch (error) {
        if (error.status === 'NOT_FOUND') return null;
        throw error;
      }
    },
    // Sin fecha devuelve toda la colección. Con fecha, solo lo guardado desde ese momento.
    async list(collection, since) {
      const updatedAt = { fieldPath: 'updatedAt' };
      try {
        const rows = await request(`${documents}:runQuery`, { structuredQuery: {
          from: [{ collectionId: collection }],
          ...(since && {
            where: { fieldFilter: { field: updatedAt, op: 'GREATER_THAN_OR_EQUAL', value: { timestampValue: since } } },
            orderBy: [{ field: updatedAt }],
          }),
        } });
        // Una lectura interrumpida no puede pasar por una colección con menos documentos.
        if (rows.some(({ error }) => error)) throw new FirestoreError('Firestore interrumpió la lectura.');
        return rows.filter(({ document }) => document).map(({ document }) => decodeDocument(document));
      } catch (error) {
        if (error.status === 'NOT_FOUND') {
          throw new FirestoreError('El proyecto de Firebase todavía no tiene una base de Firestore (default). Créala en la consola.', 'setup');
        }
        throw error;
      }
    },
    async count(collection) {
      const [{ result }] = await request(`${documents}:runAggregationQuery`, { structuredAggregationQuery: {
        structuredQuery: { from: [{ collectionId: collection }] },
        aggregations: [{ alias: 'total', count: {} }],
      } });
      return Number(result.aggregateFields.total.integerValue);
    },
    // Solo escribe si el documento sigue en la versión conocida, o si todavía no existe.
    async save(path, data, version) {
      const { updateTime } = await commit({
        update: {
          name: `${documents}/${path}`,
          fields: Object.fromEntries(Object.entries(data).map(([field, value]) => [field, encode(value)])),
        },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        currentDocument: version ? { updateTime: version } : { exists: false },
      });
      return updateTime;
    },
    async remove(path, version) {
      await commit({ delete: `${documents}/${path}`, currentDocument: { updateTime: version } });
    },
    close: () => closing.abort(),
  };
}
