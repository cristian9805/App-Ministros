// Servicio en vivo: canción en pantalla, tono, capo, cuenta regresiva y asistencia.
// Pertenece a esta PC y no se sincroniza con Firebase, salvo la duración de la cuenta regresiva, los botones de partes y su resaltado.

import { randomUUID } from 'node:crypto';
import { defaultCountdownSeconds, maxCountdownSeconds, minCountdownSeconds } from '../../shared/projection-countdown.js';
import { defaultSongHighlight, parseSongHighlight } from '../../shared/song-highlight.js';

export function createServiceStore(db) {
  // El índice único parcial permite un servicio abierto. La clave compuesta evita duplicar ingresos.
  db.exec(`
    CREATE TABLE IF NOT EXISTS services (
      id TEXT PRIMARY KEY,
      song_id TEXT,
      capo_override INTEGER CHECK (capo_override BETWEEN 0 AND 12),
      next_song_id TEXT,
      next_song_at INTEGER,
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
    CREATE TABLE IF NOT EXISTS projection_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      countdown_seconds INTEGER NOT NULL CHECK (countdown_seconds BETWEEN ${minCountdownSeconds} AND ${maxCountdownSeconds})
    ) STRICT;
    CREATE TABLE IF NOT EXISTS song_part_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      enabled INTEGER NOT NULL CHECK (enabled IN (0, 1))
    ) STRICT;
    CREATE TABLE IF NOT EXISTS song_highlight_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      style TEXT NOT NULL
    ) STRICT;
  `);
  const serviceColumns = new Set(db.prepare('PRAGMA table_info(services)').all().map(({ name }) => name));
  if (!serviceColumns.has('capo_override')) {
    db.exec('ALTER TABLE services ADD COLUMN capo_override INTEGER CHECK (capo_override BETWEEN 0 AND 12)');
  }
  if (!serviceColumns.has('next_song_id')) db.exec('ALTER TABLE services ADD COLUMN next_song_id TEXT');
  if (!serviceColumns.has('next_song_at')) db.exec('ALTER TABLE services ADD COLUMN next_song_at INTEGER');

  const findActive = db.prepare(`SELECT id, song_id AS songId, next_song_id AS nextSongId, next_song_at AS nextSongAt
    FROM services WHERE ended_at IS NULL`);
  const findJoined = db.prepare('SELECT musician_id AS musicianId FROM service_attendance WHERE service_id = ? ORDER BY musician_id');
  const insertService = db.prepare('INSERT INTO services (id) VALUES (?) ON CONFLICT DO NOTHING');
  // Conserva la convocatoria de un servicio de evento que ya estaba activo al actualizar.
  const hasLegacyEvents = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'service_events'").get();
  const findEvent = hasLegacyEvents &&
    db.prepare('SELECT event_name, participant_ids FROM service_events WHERE service_id = ?');
  const insertAttendance = db.prepare('INSERT INTO service_attendance VALUES (?, ?) ON CONFLICT DO NOTHING');
  const updateSong = db.prepare(`UPDATE services SET song_id = ?, capo_override = NULL, next_song_id = NULL, next_song_at = NULL
    WHERE id = ? AND ended_at IS NULL`);
  const resetSong = db.prepare('UPDATE services SET capo_override = NULL WHERE id = ? AND ended_at IS NULL');
  const scheduleSong = db.prepare(`UPDATE services SET next_song_id = ?, next_song_at = ? WHERE id = ? AND ended_at IS NULL`);
  const cancelCountdown = db.prepare(`UPDATE services SET next_song_id = NULL, next_song_at = NULL
    WHERE id = ? AND ended_at IS NULL AND next_song_at IS NOT NULL`);
  const findCountdownSeconds = db.prepare('SELECT countdown_seconds AS seconds FROM projection_settings WHERE id = 1');
  const saveCountdownSeconds = db.prepare(`INSERT INTO projection_settings (id, countdown_seconds) VALUES (1, ?)
    ON CONFLICT(id) DO UPDATE SET countdown_seconds = excluded.countdown_seconds`);
  const findSongParts = db.prepare('SELECT enabled FROM song_part_settings WHERE id = 1');
  const saveSongParts = db.prepare(`INSERT INTO song_part_settings (id, enabled) VALUES (1, ?)
    ON CONFLICT(id) DO UPDATE SET enabled = excluded.enabled`);
  const findSongHighlight = db.prepare('SELECT style FROM song_highlight_settings WHERE id = 1');
  const saveSongHighlight = db.prepare(`INSERT INTO song_highlight_settings (id, style) VALUES (1, ?)
    ON CONFLICT(id) DO UPDATE SET style = excluded.style`);
  const findTone = db.prepare('SELECT tone FROM service_tones WHERE service_id = ?');
  const removeTone = db.prepare('DELETE FROM service_tones WHERE service_id = ?');
  const updateTone = db.prepare(`
    INSERT INTO service_tones (service_id, tone) VALUES (?, ?)
    ON CONFLICT(service_id) DO UPDATE SET tone = excluded.tone
    WHERE service_tones.tone <> excluded.tone
  `);
  const findCapo = db.prepare('SELECT capo_override AS capo FROM services WHERE id = ?');
  const updateCapo = db.prepare('UPDATE services SET capo_override = ? WHERE id = ? AND ended_at IS NULL AND capo_override IS NOT ?');
  const endService = db.prepare(`UPDATE services SET ended_at = ?, capo_override = NULL, next_song_id = NULL, next_song_at = NULL
    WHERE id = ? AND ended_at IS NULL`);

  return {
    getCountdownSeconds() {
      return findCountdownSeconds.get()?.seconds ?? defaultCountdownSeconds;
    },
    setCountdownSeconds(seconds) {
      saveCountdownSeconds.run(seconds);
    },
    // Los botones de partes empiezan apagados hasta que un administrador los active.
    getSongParts() {
      return findSongParts.get()?.enabled === 1;
    },
    setSongParts(enabled) {
      saveSongParts.run(Number(enabled));
    },
    getSongHighlight() {
      return parseSongHighlight(findSongHighlight.get()?.style) ?? defaultSongHighlight;
    },
    setSongHighlight(highlight) {
      saveSongHighlight.run(JSON.stringify(highlight));
    },
    // Reconstruye el estado desde SQLite, incluso después de reiniciar el servidor.
    getActive() {
      const active = findActive.get();
      if (!active) return null;
      const { nextSongId, nextSongAt, ...service } = active;
      const event = findEvent?.get(service.id);

      return {
        ...service,
        ...(nextSongId && nextSongAt && { countdown: { songId: nextSongId, endsAt: nextSongAt } }),
        ...(event && { event: { name: event.event_name, participantIds: JSON.parse(event.participant_ids) } }),
        joinedIds: findJoined.all(service.id).map(({ musicianId }) => musicianId),
      };
    },
    scheduleSong(serviceId, songId, endsAt) {
      scheduleSong.run(songId, endsAt, serviceId);
    },
    cancelCountdown(serviceId) {
      return cancelCountdown.run(serviceId).changes > 0;
    },
    start() {
      return insertService.run(randomUUID()).changes > 0;
    },
    join(serviceId, musicianId) {
      return insertAttendance.run(serviceId, musicianId).changes > 0;
    },
    // Cada canción empieza con su tono y su capo guardados. keepCountdown los restablece en la canción actual.
    selectSong(serviceId, songId, { keepCountdown = false } = {}) {
      db.exec('BEGIN IMMEDIATE');
      try {
        if ((keepCountdown ? resetSong.run(serviceId) : updateSong.run(songId, serviceId)).changes) removeTone.run(serviceId);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    getTone(serviceId) {
      return findTone.get(serviceId)?.tone;
    },
    // Sin un tono, vuelve al guardado en la canción.
    setTone(serviceId, tone) {
      return (tone ? updateTone.run(serviceId, tone) : removeTone.run(serviceId)).changes > 0;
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
