import { randomUUID } from 'node:crypto';

export function createServiceStore(db) {
  // El índice único parcial permite un servicio abierto. La clave compuesta evita duplicar ingresos.
  db.exec(`
    CREATE TABLE IF NOT EXISTS services (
      id TEXT PRIMARY KEY,
      song_id TEXT,
      capo_override INTEGER CHECK (capo_override BETWEEN 0 AND 12),
      ended_at TEXT
    ) STRICT;
    CREATE UNIQUE INDEX IF NOT EXISTS one_active_service
      ON services ((1)) WHERE ended_at IS NULL;
    CREATE TABLE IF NOT EXISTS service_attendance (
      service_id TEXT NOT NULL REFERENCES services(id),
      musician_id TEXT NOT NULL,
      PRIMARY KEY (service_id, musician_id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS service_tones (
      service_id TEXT PRIMARY KEY REFERENCES services(id),
      tone TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS service_events (
      service_id TEXT PRIMARY KEY REFERENCES services(id),
      event_id TEXT NOT NULL,
      event_name TEXT NOT NULL,
      participant_ids TEXT NOT NULL
    ) STRICT;
  `);
  if (!db.prepare('PRAGMA table_info(services)').all().some(({ name }) => name === 'capo_override')) {
    db.exec('ALTER TABLE services ADD COLUMN capo_override INTEGER CHECK (capo_override BETWEEN 0 AND 12)');
  }

  const findActive = db.prepare('SELECT id, song_id AS songId FROM services WHERE ended_at IS NULL');
  const findJoined = db.prepare('SELECT musician_id AS musicianId FROM service_attendance WHERE service_id = ? ORDER BY musician_id');
  const insertService = db.prepare('INSERT INTO services (id) VALUES (?) ON CONFLICT DO NOTHING');
  const insertEvent = db.prepare('INSERT INTO service_events VALUES (?, ?, ?, ?)');
  const findEvent = db.prepare('SELECT event_id, event_name, participant_ids FROM service_events WHERE service_id = ?');
  const insertAttendance = db.prepare('INSERT INTO service_attendance VALUES (?, ?) ON CONFLICT DO NOTHING');
  const updateSong = db.prepare('UPDATE services SET song_id = ?, capo_override = NULL WHERE id = ? AND ended_at IS NULL');
  const findTone = db.prepare('SELECT tone FROM service_tones WHERE service_id = ?');
  const removeTone = db.prepare('DELETE FROM service_tones WHERE service_id = ?');
  const updateTone = db.prepare(`
    INSERT INTO service_tones (service_id, tone) VALUES (?, ?)
    ON CONFLICT(service_id) DO UPDATE SET tone = excluded.tone
  `);
  const findCapo = db.prepare('SELECT capo_override AS capo FROM services WHERE id = ?');
  const updateCapo = db.prepare('UPDATE services SET capo_override = ? WHERE id = ? AND ended_at IS NULL AND capo_override IS NOT ?');
  const endService = db.prepare('UPDATE services SET ended_at = ?, capo_override = NULL WHERE id = ? AND ended_at IS NULL');

  return {
    // Reconstruye el estado desde SQLite, incluso después de reiniciar el servidor.
    getActive() {
      const service = findActive.get();
      if (!service) return null;
      const event = findEvent.get(service.id);

      return {
        ...service,
        ...(event && { event: { id: event.event_id, name: event.event_name, participantIds: JSON.parse(event.participant_ids) } }),
        joinedIds: findJoined.all(service.id).map(({ musicianId }) => musicianId),
      };
    },
    start(event) {
      const id = randomUUID();
      if (!insertService.run(id).changes) return false;
      if (event) insertEvent.run(id, event.id, event.name, JSON.stringify(event.participantIds));
      return true;
    },
    join(serviceId, musicianId) {
      return insertAttendance.run(serviceId, musicianId).changes > 0;
    },
    selectSong(serviceId, songId) {
      db.exec('BEGIN IMMEDIATE');
      try {
        if (updateSong.run(songId, serviceId).changes) removeTone.run(serviceId);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    getTone(serviceId) {
      return findTone.get(serviceId)?.tone;
    },
    setTone(serviceId, tone) {
      if (tone) updateTone.run(serviceId, tone);
      else removeTone.run(serviceId);
    },
    getCapo(serviceId) {
      return findCapo.get(serviceId)?.capo;
    },
    setCapo(serviceId, capo) {
      return updateCapo.run(capo, serviceId, capo).changes > 0;
    },
    // Finalizar conserva el registro y su asistencia al marcar la fecha de cierre.
    end(serviceId) {
      endService.run(new Date().toISOString(), serviceId);
    },
  };
}
