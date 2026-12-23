import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { listenForStop, stopRunning } from '../scripts/background-control.js';
import { createFirstDatabase } from '../scripts/first-database.js';
import { openFunnel, tailscaleHostname } from '../scripts/tailscale-funnel.js';
import { createAuthStore } from '../src/auth-store.js';
import { openDatabase } from '../src/database.js';

test('a new start closes the running instance and waits for it', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'ministros-control-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const address = process.platform === 'win32' ? `\\\\.\\pipe\\ministros-test-${process.pid}` : join(folder, 'control.sock');

  assert.equal(await stopRunning(address), false);
  const sockets = [];
  let stops = 0;
  const server = await listenForStop(address, () => {
    stops++;
    server.close();
    for (const socket of sockets) socket.destroy();
  });
  server.on('connection', (socket) => sockets.push(socket));
  assert.equal(await stopRunning(address), true);
  assert.equal(stops, 1);
});

test('opens the public link once and leaves other programs alone', async () => {
  const hostname = 'ministros.example.ts.net';
  const target = 'http://127.0.0.1:3010';
  const address = `${hostname}:443`;
  const calls = [];
  const tailscale = (config) => async (...args) => {
    calls.push(args.join(' '));
    return args[0] === 'status'
      ? JSON.stringify({ BackendState: config, Self: { DNSName: `${hostname}.` } })
      : JSON.stringify(config);
  };
  const published = (proxy) => ({
    TCP: { 443: { HTTPS: true } }, Web: { [address]: { Handlers: { '/': { Proxy: proxy } } } }, AllowFunnel: { [address]: true },
  });

  assert.equal(await tailscaleHostname(tailscale('Running')), hostname);
  await assert.rejects(tailscaleHostname(tailscale('Stopped')), /no está conectado/);

  calls.length = 0;
  await openFunnel(hostname, target, tailscale({}));
  assert.deepEqual(calls, ['serve status --json', `funnel --bg --yes ${target}`]);

  calls.length = 0;
  await openFunnel(hostname, target, tailscale(published(target)));
  assert.deepEqual(calls, ['serve status --json']);
  await assert.rejects(openFunnel(hostname, target, tailscale(published('http://127.0.0.1:9999'))), /otro programa/);
});

test('creates an administrator once when there is no data and keeps an existing database', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'ministros-primera-base-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const database = join(folder, 'data', 'piloto.sqlite');

  const passwordFile = await createFirstDatabase(database);
  const password = (await readFile(passwordFile, 'utf8')).match(/^Clave: (\S+)/m)[1];
  const db = openDatabase(database);
  try {
    const user = await createAuthStore(db).authenticate('cristian', password);
    assert.equal(user.role, 'coordinator');
    assert.equal(Boolean(user.isAdmin), true);
  } finally {
    db.close();
  }

  const saved = await readFile(database);
  assert.equal(await createFirstDatabase(database), null);
  assert.deepEqual(await readFile(database), saved);
});
