import { randomUUID } from 'node:crypto';

export const calendarCoverLimit = 32 * 1024;
// null representa al coordinador. Los demás solo acceden a los eventos que los incluyen.
const visibleTo = '(? IS NULL OR ? IN (SELECT value FROM json_each(participant_ids)))';
const fields = 'id, name, location, starts_at, participant_ids, reminder_minutes, cover_type, revision';

function eventFromRow(row) {
  return {
    id: row.id,
    name: row.name,
    location: row.location,
    startsAt: row.starts_at,
    participantIds: JSON.parse(row.participant_ids),
    reminderMinutes: JSON.parse(row.reminder_minutes),
    hasCover: row.cover_type !== null,
    revision: row.revision,
  };
}

function withCoverPreview(event, file) {
  if (file?.cover?.length && file.cover.length <= calendarCoverLimit) {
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
      revision INTEGER NOT NULL DEFAULT 1,
      song_ids TEXT NOT NULL DEFAULT '[]',
      setlist_revision INTEGER NOT NULL DEFAULT 1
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
  if (!columns.includes('song_ids')) {
    db.exec("ALTER TABLE calendar_events ADD COLUMN song_ids TEXT NOT NULL DEFAULT '[]'");
  }
  if (!columns.includes('setlist_revision')) {
    db.exec('ALTER TABLE calendar_events ADD COLUMN setlist_revision INTEGER NOT NULL DEFAULT 1');
  }
  const list = db.prepare(`SELECT ${fields} FROM calendar_events WHERE ${visibleTo} ORDER BY starts_at, id`);
  const findCover = db.prepare(`
    SELECT CASE WHEN cover_thumbnail IS NULL THEN cover_type ELSE 'image/jpeg' END AS cover_type,
      COALESCE(cover_thumbnail, cover) AS cover
    FROM calendar_events WHERE id = ? AND ${visibleTo} AND cover IS NOT NULL
  `);
  const upcoming = db.prepare(`
    SELECT id, name, starts_at, reminder_minutes FROM calendar_events
    WHERE starts_at >= ? AND starts_at <= ? AND ${visibleTo} ORDER BY starts_at, id
  `);
  const insert = db.prepare(`
    INSERT INTO calendar_events (id, name, location, starts_at, participant_ids, reminder_minutes, cover_type, cover)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING ${fields}
  `);
  const update = db.prepare(`
    UPDATE calendar_events SET name = :name, location = :location, starts_at = :startsAt,
      participant_ids = :participants, reminder_minutes = :reminders,
      cover_type = COALESCE(:coverType, cover_type), cover = COALESCE(:cover, cover),
      cover_thumbnail = CASE WHEN :cover IS NULL THEN cover_thumbnail ELSE NULL END, revision = revision + 1
    WHERE id = :id AND revision = :revision RETURNING ${fields}
  `);
  const exists = db.prepare('SELECT 1 FROM calendar_events WHERE id = ?');
  const findSetlist = db.prepare(`
    SELECT name, participant_ids, song_ids, setlist_revision FROM calendar_events WHERE id = ? AND ${visibleTo}
  `);
  const updateSetlist = db.prepare(`
    UPDATE calendar_events SET song_ids = ?, setlist_revision = setlist_revision + 1
    WHERE id = ? AND setlist_revision = ?
  `);
  const remove = db.prepare('DELETE FROM calendar_events WHERE id = ? AND revision = ?');

  return {
    getSetlist(id, userId) {
      const row = findSetlist.get(id, userId, userId);
      return row && { name: row.name, participantIds: JSON.parse(row.participant_ids),
        songIds: JSON.parse(row.song_ids), revision: row.setlist_revision };
    },
    updateSetlist(id, songIds, revision) {
      return updateSetlist.run(JSON.stringify(songIds), id, revision).changes > 0;
    },
    list(userId, now = Date.now()) {
      const events = list.all(userId, userId).map(eventFromRow);
      const next = events.find((event) => event.startsAt >= now);
      // Include only a small featured cover in the first calendar response.
      if (next?.hasCover) {
        withCoverPreview(next, findCover.get(next.id, userId, userId));
      }
      return events;
    },
    cover(id, userId) {
      return findCover.get(id, userId, userId);
    },
    reminders(userId, now) {
      // Entre los avisos ya activos se elige el más próximo al inicio del evento.
      return upcoming.all(now, now + 86_400_000, userId, userId).flatMap((row) => {
        const minutes = JSON.parse(row.reminder_minutes).find((lead) => row.starts_at - lead * 60_000 <= now);
        return minutes === undefined ? [] : [{ id: row.id, name: row.name, startsAt: row.starts_at, minutes }];
      });
    },
    create({ name, location, startsAt, participantIds, reminderMinutes, coverType, cover }) {
      const event = eventFromRow(insert.get(randomUUID(), name, location, startsAt, JSON.stringify(participantIds),
        JSON.stringify(reminderMinutes), coverType, cover));
      return withCoverPreview(event, { cover, cover_type: coverType });
    },
    update(id, revision, { name, location, startsAt, participantIds, reminderMinutes, coverType, cover }) {
      const row = update.get({ id, revision, name, location, startsAt, coverType, cover,
        participants: JSON.stringify(participantIds), reminders: JSON.stringify(reminderMinutes) });
      if (!row) return exists.get(id) ? { conflict: true } : null;
      return { event: withCoverPreview(eventFromRow(row), row.cover_type ? findCover.get(id, null, null) : null) };
    },
    remove(id, revision) {
      // A retry can succeed if another request already removed the event.
      return remove.run(id, revision).changes > 0 || !exists.get(id);
    },
  };
}
