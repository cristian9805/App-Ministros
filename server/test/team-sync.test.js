import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAuthStore, primaryAdministratorId } from '../src/auth-store.js';
import { createCalendarStore } from '../src/calendar-store.js';
import { createChatPush } from '../src/chat-push.js';
import { createChatStore } from '../src/chat-store.js';
import { createCloudSync } from '../src/cloud-sync.js';
import { openDatabase } from '../src/database.js';
import { createServiceStore } from '../src/service-store.js';
import { teamCollections } from '../src/team-sync.js';
import { createCloud } from './fake-firestore.js';

const photo = Buffer.from([255, 216, 255, 1, 2, 255, 217]);
const event = (name) => ({ name, location: 'Iglesia', startsAt: Date.now() + 1000, reminderMinutes: [30], coverType: 'image/jpeg', cover: photo });

async function createComputer(t, cloud, password) {
  const db = openDatabase(':memory:');
  const service = createServiceStore(db);
  const auth = createAuthStore(db);
  const calendar = createCalendarStore(db);
  const chat = createChatStore(db);
  createChatPush(db);
  await auth.addAccount({ id: primaryAdministratorId, name: 'Cristian', role: 'coordinator', password });
  const changes = [];
  const messages = [];
  const cloudSync = createCloudSync(db, {
    cloud, collections: teamCollections(db), refreshDelay: 0,
    onChange: (names) => changes.push(...names), log: (message) => messages.push(message),
  });
  t.after(() => { cloudSync.close(); db.close(); });
  let sent = 0;
  return {
    db, service, auth, calendar, chat, changes, messages,
    sync: cloudSync.sync,
    // Equivale a recargar la app en el navegador.
    reload() { cloudSync.refresh('usuarios'); return cloudSync.sync(); },
    register: (username, name = username) => auth.registerMember({ name, username, position: 'Pianista', password: 'clave-de-prueba' }),
    say: (user, body) => chat.send(user, (++sent).toString(16).padStart(32, password === 'casa' ? 'a' : '0'), body).message,
    read: (id) => chat.list(id, {}).messages.map(({ body }) => body),
  };
}

async function exchange(...computers) {
  for (let round = 0; round < 3; round++) for (const { reload } of computers) await reload();
}

test('a new database recovers accounts, photos, chat, events and settings', async (t) => {
  const cloud = createCloud();
  const home = await createComputer(t, cloud, 'casa');
  const token = home.auth.createSession(primaryAdministratorId);
  const ana = await home.register('ana.voz', 'Ana Morales');
  home.auth.saveProfilePhoto(ana.id, photo);
  await home.auth.changeMemberDetails(token, primaryAdministratorId, { password: 'clave-real' });
  home.say(ana, 'Antes de Luis');
  const luis = await home.register('luis', 'Luis Vega');
  home.say(ana, 'Hola, Luis');
  const saved = home.calendar.create(event('Ensayo'));
  home.service.setCountdownSeconds(25);
  await home.sync();

  const server = await createComputer(t, cloud, 'inicial');
  await server.sync();
  assert.deepEqual(new Set(server.changes), new Set(['usuarios', 'mensajes', 'eventos', 'ajustes']));
  assert.equal(await server.auth.authenticate('cristian', 'inicial'), null);
  assert.equal((await server.auth.authenticate('cristian', 'clave-real')).isAdmin, 1);
  assert.equal((await server.auth.authenticate('ana.voz', 'clave-de-prueba')).id, ana.id);
  assert.deepEqual(server.auth.profile(ana.id), home.auth.profile(ana.id));
  for (const { id } of [ana, luis]) assert.deepEqual(server.read(id), home.read(id));
  assert.ok(!server.read(luis.id).includes('Antes de Luis'));
  assert.deepEqual(Buffer.from(server.calendar.cover(saved.id).cover), photo);
  assert.equal(server.service.getCountdownSeconds(), 25);

  // Sin cambios nuevos nadie vuelve a escribir en la nube.
  const versions = () => [...cloud.documents.values()].map(({ version }) => version);
  const before = versions();
  await exchange(server, home);
  assert.deepEqual(versions(), before);
});

test('an established installation keeps its administrator when a new one connected first', async (t) => {
  const cloud = createCloud();
  const server = await createComputer(t, cloud, 'inicial');
  await server.sync();
  const home = await createComputer(t, cloud, 'casa');
  // Así queda una base anterior a la sincronización que ya tenía miembros.
  home.db.exec('UPDATE accounts SET changed_at = 1');
  await exchange(home, server);
  assert.ok(await server.auth.authenticate('cristian', 'casa'));
  assert.ok(await home.auth.authenticate('cristian', 'casa'));
});

test('chat changes from both computers are combined', async (t) => {
  const cloud = createCloud();
  const home = await createComputer(t, cloud, 'casa');
  const ana = await home.register('ana.voz');
  const [first, second] = [home.say(ana, 'uno'), home.say(ana, 'dos')];
  home.say(ana, 'tres');
  const server = await createComputer(t, cloud, 'inicial');
  await exchange(home, server);
  const cristian = primaryAdministratorId;
  const localId = (computer, body) => computer.chat.list(cristian, {}).messages.find((message) => message.body === body).id;

  home.chat.change(ana, first.id, 'edit', 'uno editado');
  server.chat.change({ id: cristian }, localId(server, 'uno'), 'hide');
  server.chat.change(ana, localId(server, 'dos'), 'delete');
  home.chat.change(ana, second.id, 'edit', 'dos editado');
  await exchange(home, server);
  for (const computer of [home, server]) {
    assert.deepEqual(computer.read(cristian).slice(-1), ['tres']);
    assert.ok(!computer.read(cristian).some((body) => body.startsWith('uno') || body.startsWith('dos')));
    assert.ok(computer.read(ana.id).includes('uno editado'));
  }

  server.chat.clear(cristian);
  await exchange(server, home);
  assert.deepEqual(home.read(cristian), []);
  assert.ok(home.read(ana.id).includes('tres'));
  const after = [...cloud.documents.values()].map(({ version }) => version);
  await exchange(server, home);
  assert.deepEqual([...cloud.documents.values()].map(({ version }) => version), after);
});

test('a password change or a deletion closes the sessions on the other computer', async (t) => {
  const cloud = createCloud();
  const home = await createComputer(t, cloud, 'casa');
  const ana = await home.register('ana.voz');
  const luis = await home.register('luis');
  const server = await createComputer(t, cloud, 'inicial');
  await exchange(home, server);
  const [anaSession, luisSession] = [ana, luis].map(({ id }) => server.auth.createSession(id));
  const token = home.auth.createSession(primaryAdministratorId);
  await home.auth.changeMemberDetails(token, ana.id, { password: 'otra-clave' });
  home.auth.deleteMember(token, luis.id);
  // Un cambio en la otra PC no recupera la cuenta eliminada.
  server.auth.saveProfilePhoto(luis.id, photo);
  await server.sync();
  await exchange(home, server);
  assert.ok(!cloud.documents.has(`usuarios/${luis.id}`));
  assert.equal(server.auth.getSession(anaSession), undefined);
  assert.equal(server.auth.getSession(luisSession), undefined);
  assert.ok(!server.auth.manageableMembers().some(({ id }) => id === luis.id));
  assert.ok(!home.auth.manageableMembers().some(({ id }) => id === luis.id));
});

test('two people with the same username keep separate accounts', async (t) => {
  const cloud = createCloud();
  const home = await createComputer(t, cloud, 'casa');
  const server = await createComputer(t, cloud, 'inicial');
  const [first, second] = [await home.register('ana'), await server.register('ana')];
  await exchange(home, server);
  for (const { auth } of [home, server]) {
    assert.equal(auth.usernameFor(first.id), 'ana');
    assert.equal(auth.usernameFor(second.id), 'ana-2');
  }
});

test('deleted events disappear everywhere, also when they were edited on another computer', async (t) => {
  const cloud = createCloud();
  const home = await createComputer(t, cloud, 'casa');
  const server = await createComputer(t, cloud, 'inicial');
  const [deleted, edited] = [home.calendar.create(event('Cancelado')), home.calendar.create(event('Ensayo'))];
  await exchange(home, server);
  home.calendar.remove(deleted.id, 1);
  home.calendar.remove(edited.id, 1);
  server.calendar.update(edited.id, 1, { ...event('Ensayo general'), cover: null, coverType: null });
  await exchange(home, server);
  for (const { calendar } of [home, server]) assert.deepEqual(calendar.list(), []);
  assert.ok(![...cloud.documents.keys()].some((path) => path.startsWith('eventos/')));
});

test('messages and events deleted in the Firebase console disappear, even the last one', async (t) => {
  const cloud = createCloud();
  const home = await createComputer(t, cloud, 'casa');
  const ana = await home.register('ana');
  const [first] = [home.say(ana, 'uno'), home.say(ana, 'dos')];
  home.calendar.create(event('Ensayo'));
  await home.sync();
  const paths = (name) => [...cloud.documents.keys()].filter((path) => path.startsWith(`${name}/`));

  // Eliminar en la app borra el documento, no deja una marca.
  const total = paths('mensajes').length;
  home.chat.change(ana, first.id, 'delete');
  await home.sync();
  assert.equal(paths('mensajes').length, total - 1);

  for (const path of [...paths('mensajes'), ...paths('eventos')]) cloud.documents.delete(path);
  // Basta la consulta periódica, sin recargar la app.
  await home.sync();
  assert.deepEqual(home.read(ana.id), []);
  assert.deepEqual(home.calendar.list(), []);
  await exchange(home);
  assert.deepEqual([...paths('mensajes'), ...paths('eventos')], []);
});

test('marks left by earlier versions become real deletions', async (t) => {
  const cloud = createCloud();
  const home = await createComputer(t, cloud, 'casa');
  const saved = home.calendar.create(event('Ensayo'));
  await home.sync();
  cloud.put(`eventos/${saved.id}`, { deleted: true });
  await exchange(home);
  assert.deepEqual(home.calendar.list(), []);
  assert.ok(!cloud.documents.has(`eventos/${saved.id}`));
});

test('an empty Firestore database recovers everything from the local copy', async (t) => {
  const cloud = createCloud();
  const home = await createComputer(t, cloud, 'casa');
  const ana = await home.register('ana');
  home.say(ana, 'Hola');
  home.calendar.create(event('Ensayo'));
  await home.sync();
  const before = [...cloud.documents.keys()].sort();
  cloud.documents.clear();
  await exchange(home);
  assert.ok(home.read(ana.id).includes('Hola'));
  assert.deepEqual([...cloud.documents.keys()].filter((path) => !path.startsWith('ajustes/')).sort(),
    before.filter((path) => !path.startsWith('ajustes/')));
});

test('an administrator can delete any message or the whole chat', async (t) => {
  const home = await createComputer(t, createCloud(), 'casa');
  const ana = await home.register('ana');
  const message = home.say(ana, 'uno');
  const [admin, other] = [{ id: primaryAdministratorId, isAdmin: 1 }, { id: primaryAdministratorId }];
  assert.equal(home.chat.change(other, message.id, 'delete'), 'forbidden');
  assert.equal(home.chat.change(admin, message.id, 'edit', 'x'), 'forbidden');
  assert.equal(home.chat.change(admin, message.id, 'delete'), 'saved');
  home.say(ana, 'dos');
  home.chat.clearAll();
  assert.deepEqual(home.read(ana.id), []);
});

test('expired messages leave both computers and the cloud, and the duration is shared', async (t) => {
  const cloud = createCloud();
  const home = await createComputer(t, cloud, 'casa');
  const ana = await home.register('ana');
  const [old, recent] = [home.say(ana, 'viejo'), home.say(ana, 'reciente')];
  home.chat.change({ id: primaryAdministratorId }, old.id, 'hide');
  home.service.setCountdownSeconds(25);
  const age = (id, days) => home.db.prepare('UPDATE group_chat_messages SET sent_at = sent_at - ? WHERE id = ?').run(days * 86_400_000, id);
  age(old.id, 8);
  age(recent.id, 6);
  const server = await createComputer(t, cloud, 'inicial');
  await exchange(home, server);
  const messages = () => [...cloud.documents.values()].filter(({ data }) => data.body).map(({ data }) => data.body);
  assert.ok(messages().includes('viejo'));

  assert.equal(home.chat.removeExpired(), false);
  home.chat.setLifetimeMinutes(7 * 1440);
  assert.equal(home.chat.removeExpired(), true);
  assert.equal(home.chat.removeExpired(), false);
  await exchange(home, server);
  assert.ok(!messages().includes('viejo') && messages().includes('reciente'));
  for (const computer of [home, server]) {
    assert.ok(!computer.read(ana.id).includes('viejo') && computer.read(ana.id).includes('reciente'));
    assert.equal(computer.chat.lifetimeMinutes(), 7 * 1440);
    assert.equal(computer.service.getCountdownSeconds(), 25);
  }

  // Al desactivarlos también se comparte. Un valor desconocido en la nube no cambia el plazo.
  server.chat.setLifetimeMinutes(0);
  await exchange(server, home);
  assert.equal(home.chat.lifetimeMinutes(), 0);
  cloud.put('ajustes/mensajes-temporales', { lifetimeMinutes: 2 });
  await exchange(home);
  assert.equal(home.chat.lifetimeMinutes(), 0);
  // El plazo que guardó la primera versión, en días, sigue valiendo.
  cloud.put('ajustes/mensajes-temporales', { lifetimeDays: 14 });
  await exchange(home);
  assert.equal(home.chat.lifetimeMinutes(), 14 * 1440);
});

test('the song highlight is shared between computers and ignores a broken document', async (t) => {
  const cloud = createCloud();
  const home = await createComputer(t, cloud, 'casa');
  const server = await createComputer(t, cloud, 'inicial');
  const highlight = { ...home.service.getSongHighlight(), dark: { color: '#3366cc', intensity: 40, blinks: 5, speed: 'fast' } };
  home.service.setSongHighlight(highlight);
  await exchange(home, server);
  assert.deepEqual(server.service.getSongHighlight(), highlight);
  cloud.put('ajustes/resaltado-de-partes', { songHighlight: '{' });
  await exchange(home);
  assert.deepEqual(home.service.getSongHighlight(), highlight);
});

test('roles edited in the Firebase console apply when the app is reloaded', async (t) => {
  const cloud = createCloud();
  const home = await createComputer(t, cloud, 'casa');
  const member = await home.register('cristian980527');
  await home.sync();
  // La consola cambia el contenido y la versión, sin tocar la fecha que usa la app.
  const editInConsole = (id, changes) => {
    const document = cloud.documents.get(`usuarios/${id}`);
    cloud.documents.set(`usuarios/${id}`, { ...document, version: `${document.version}-consola`, data: { ...document.data, ...changes } });
  };
  editInConsole(member.id, { isAdmin: true });
  editInConsole(primaryAdministratorId, { isAdmin: false });

  await home.reload();
  const token = home.auth.createSession(member.id);
  assert.deepEqual(home.auth.getSession(token), { id: member.id, name: 'cristian980527', role: 'coordinator', isAdmin: 1 });
  await home.sync();
  assert.equal(cloud.documents.get(`usuarios/${member.id}`).data.role, 'coordinator');
  // La cuenta inicial deja de estar protegida cuando ya no es administradora, también al abrir la base de nuevo.
  createAuthStore(home.db);
  assert.equal(home.auth.deleteMember(home.auth.createSession(primaryAdministratorId), member.id), 'forbidden');
  assert.equal(await home.auth.changeMemberDetails(token, primaryAdministratorId, { role: 'musician' }), 'saved');
  assert.equal(home.auth.deleteMember(token, primaryAdministratorId), 'saved');
});

test('an account deleted in the Firebase console disappears and stays deleted', async (t) => {
  const cloud = createCloud();
  const home = await createComputer(t, cloud, 'casa');
  const [ana, luis] = [await home.register('ana'), await home.register('luis')];
  home.say(ana, 'Hola');
  await home.sync();
  const session = home.auth.createSession(ana.id);
  cloud.documents.delete(`usuarios/${ana.id}`);
  await home.reload();
  await exchange(home);
  assert.equal(home.auth.getSession(session), undefined);
  assert.equal(await home.auth.authenticate('ana', 'clave-de-prueba'), null);
  assert.ok(home.read(luis.id).includes('Hola'));
  assert.deepEqual(home.auth.manageableMembers().map(({ username }) => username).sort(), ['cristian', 'luis']);
  assert.ok(!cloud.documents.has(`usuarios/${ana.id}`));

  // Una PC nueva recibe los mensajes sin recuperar la cuenta.
  const server = await createComputer(t, cloud, 'inicial');
  await exchange(server);
  assert.ok(server.read(primaryAdministratorId).includes('Hola'));
  assert.ok(!cloud.documents.has(`usuarios/${ana.id}`));
  assert.equal((await home.register('ana')).name, 'ana');

  // Una colección vacía se recupera desde la copia local.
  for (const path of [...cloud.documents.keys()]) if (path.startsWith('usuarios/')) cloud.documents.delete(path);
  await exchange(home);
  assert.equal([...cloud.documents.keys()].filter((path) => path.startsWith('usuarios/')).length, 3);
  assert.ok(await home.auth.authenticate('luis', 'clave-de-prueba'));
});

test('unusable cloud data does not break the app', async (t) => {
  const cloud = createCloud();
  const home = await createComputer(t, cloud, 'casa');
  await home.sync();
  const document = cloud.documents.get(`usuarios/${primaryAdministratorId}`).data;
  cloud.put(`usuarios/${primaryAdministratorId}`, { ...document, passwordHash: 'x', isAdmin: 'true' });
  cloud.put('mensajes/nadie_1', { authorId: 'nadie' });
  await home.sync();
  assert.equal((await home.auth.authenticate('cristian', 'casa')).isAdmin, 1);
  assert.equal(home.messages.filter((message) => message.startsWith('No se pudo usar')).length, 2);
});
