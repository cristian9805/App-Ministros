import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { listenForStop, stopRunning } from '../scripts/background-control.js';
import { openFunnel, tailscaleHostname } from '../scripts/tailscale-funnel.js';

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
