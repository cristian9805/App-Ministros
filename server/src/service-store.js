import { randomUUID } from 'node:crypto';

export function createServiceStore(db) {
  // El índice único parcial permite un servicio abierto. La clave compuesta evita duplicar ingresos.
  db.exec(`
    CREATE TABLE IF NOT EXISTS services (
      id TEXT PRIMARY KEY,
      song_id TEXT,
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
  `);

  const findActive = db.prepare('SELECT id, song_id AS songId FROM services WHERE ended_at IS NULL');
  const findJoined = db.prepare('SELECT musician_id AS musicianId FROM service_attendance WHERE service_id = ? ORDER BY musician_id');
  const insertService = db.prepare('INSERT INTO services (id) VALUES (?) ON CONFLICT DO NOTHING');
  const insertAttendance = db.prepare('INSERT INTO service_attendance VALUES (?, ?) ON CONFLICT DO NOTHING');
  const updateSong = db.prepare('UPDATE services SET song_id = ? WHERE id = ? AND ended_at IS NULL');
  const findTone = db.prepare('SELECT tone FROM service_tones WHERE service_id = ?');
  const removeTone = db.prepare('DELETE FROM service_tones WHERE service_id = ?');
  const updateTone = db.prepare(`
    INSERT INTO service_tones (service_id, tone) VALUES (?, ?)
    ON CONFLICT(service_id) DO UPDATE SET tone = excluded.tone
  `);
  const endService = db.prepare('UPDATE services SET ended_at = ? WHERE id = ? AND ended_at IS NULL');

  return {
    // Reconstruye el estado desde SQLite, incluso después de reiniciar el servidor.
    getActive() {
      const service = findActive.get();
      if (!service) return null;

      return {
        ...service,
        joinedIds: findJoined.all(service.id).map(({ musicianId }) => musicianId),
      };
    },
    start() {
      return insertService.run(randomUUID()).changes > 0;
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
    // Finalizar conserva el registro y su asistencia al marcar la fecha de cierre.
    end(serviceId) {
      endService.run(new Date().toISOString(), serviceId);
    },
  };
}
