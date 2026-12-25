import { FirestoreError } from '../src/firestore.js';

// Reproduce las versiones y las condiciones de escritura de Firestore.
export function createCloud() {
  const documents = new Map();
  let clock = 0;
  const time = () => new Date(Date.UTC(2026, 0, 1) + ++clock).toISOString();
  return {
    project: 'prueba',
    documents,
    offline: false,
    put(path, data) {
      const now = time();
      const createdAt = documents.get(path)?.createdAt ?? now;
      documents.set(path, { id: path.split('/')[1], data: structuredClone(data), version: now, updatedAt: now, createdAt });
      return now;
    },
    check() { if (this.offline) throw new Error('sin red'); },
    async get(path) { this.check(); return documents.get(path) ?? null; },
    async list(collection, since) {
      this.check();
      return [...documents].filter(([path, { updatedAt }]) => path.startsWith(`${collection}/`) && (!since || updatedAt >= since))
        .map(([, document]) => document);
    },
    async count(collection) {
      this.check();
      return [...documents.keys()].filter((path) => path.startsWith(`${collection}/`)).length;
    },
    async save(path, data, version) {
      this.check();
      if (documents.get(path)?.version !== version) throw new FirestoreError('cambió', 'conflict');
      return this.put(path, data);
    },
    async remove(path, version) {
      this.check();
      if (documents.get(path)?.version !== version) throw new FirestoreError('cambió', 'conflict');
      documents.delete(path);
    },
    close() {},
  };
}
