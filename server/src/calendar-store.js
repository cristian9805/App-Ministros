// Eventos del calendario y sus portadas. La columna participant_ids viene de versiones con convocatoria
// y ya no se usa. cover_thumbnail solo existe en eventos anteriores y tiene prioridad al mostrar la portada.

import { randomUUID } from 'node:crypto';
import { highlightedEvents } from '../../shared/event-schedule.js';

export const calendarCoverLimit = 128 * 1024;
const inlineCoverLimit = 32 * 1024;
const fields = 'id, name, location, starts_at, reminder_minutes, cover_type, revision';

function eventFromRow(row) {
  return {
    id: row.id,
    name: row.name,
    location: row.location,
    startsAt: row.starts_at,
    reminderMinutes: JSON.parse(row.reminder_minutes),
    hasCover: row.cover_type !== null,
    revision: row.revision,
  };
}

// Incluye las portadas pequeñas en la respuesta para mostrarlas sin otra solicitud.
function withCoverPreview(event, file) {
  if (file?.cover?.length && file.cover.length <= inlineCoverLimit) {
    event.coverPreview = 'data:' + file.cover_type + ';base64,' + Buffer.from(file.cover).toString('base64');
  }
  return event;
}

export function createCalendarStore(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS calendar_events (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      location TEXT NOT NULL,
      starts_at INTEGER NOT NULL,
      participant_ids TEXT NOT NULL,
      reminder_minutes TEXT NOT NULL,
      cover_type TEXT,
      cover BLOB,
      cover_thumbnail BLOB,
      revision INTEGER NOT NULL DEFAULT 1
    ) STRICT;
    CREATE INDEX IF NOT EXISTS calendar_starts_at ON calendar_events (starts_at);
  `);
  const columns = db.prepare('PRAGMA table_info(calendar_events)').all().map(({ name }) => name);
  if (!columns.includes('cover_thumbnail')) {
    db.exec('ALTER TABLE calendar_events ADD COLUMN cover_thumbnail BLOB');
  }
  if (!columns.includes('revision')) {
    db.exec('ALTER TABLE calendar_events ADD COLUMN revision INTEGER NOT NULL DEFAULT 1');
  }
  const list = db.prepare(`SELECT ${fields} FROM calendar_events ORDER BY starts_at, id`);
  const findCover = db.prepare(`
    SELECT CASE WHEN cover_thumbnail IS NULL THEN cover_type ELSE 'image/jpeg' END AS cover_type,
      COALESCE(cover_thumbnail, cover) AS cover
    FROM calendar_events WHERE id = ? AND cover IS NOT NULL
  `);
  // Completa la columna obligatoria de las bases existentes sin consultar ni sobrescribir sus asignaciones.
  const insert = db.prepare(`
    INSERT INTO calendar_events (id, name, location, starts_at, participant_ids, reminder_minutes, cover_type, cover)
    VALUES (?, ?, ?, ?, '[]', ?, ?, ?) RETURNING ${fields}
  `);
  const update = db.prepare(`
    UPDATE calendar_events SET name = :name, location = :location, starts_at = :startsAt,
      reminder_minutes = :reminders,
      cover_type = COALESCE(:coverType, cover_type), cover = COALESCE(:cover, cover),
      cover_thumbnail = CASE WHEN :cover IS NULL THEN cover_thumbnail ELSE NULL END, revision = revision + 1
    WHERE id = :id AND revision = :revision RETURNING ${fields}
  `);
  const exists = db.prepare('SELECT 1 FROM calendar_events WHERE id = ?');
  const remove = db.prepare('DELETE FROM calendar_events WHERE id = ? AND revision = ?');

  return {
    list(now = Date.now()) {
      const events = list.all().map(eventFromRow);
      const highlighted = highlightedEvents(events, now);
      // Solo los eventos destacados, en curso o el próximo, incluyen su portada en la lista.
      for (const event of events) {
        if (event.hasCover && highlighted.has(event.id)) withCoverPreview(event, findCover.get(event.id));
      }
      return events;
    },
    cover(id) {
      return findCover.get(id);
    },
    create({ name, location, startsAt, reminderMinutes, coverType, cover }) {
      const event = eventFromRow(insert.get(randomUUID(), name, location, startsAt, JSON.stringify(reminderMinutes),
        coverType, cover));
      return withCoverPreview(event, { cover, cover_type: coverType });
    },
    // Devuelve null si el evento ya no existe y conflict si otra persona lo cambió antes.
    update(id, revision, { name, location, startsAt, reminderMinutes, coverType, cover }) {
      const row = update.get({ id, revision, name, location, startsAt, coverType, cover,
        reminders: JSON.stringify(reminderMinutes) });
      if (!row) return exists.get(id) ? { conflict: true } : null;
      return { event: withCoverPreview(eventFromRow(row), row.cover_type ? findCover.get(id) : null) };
    },
    remove(id, revision) {
      // Un reintento también es válido si otra solicitud ya eliminó el evento.
      return remove.run(id, revision).changes > 0 || !exists.get(id);
    },
  };
}
