import assert from 'node:assert/strict';
import { once } from 'node:events';
import { connect } from 'node:net';
import { test } from 'node:test';
import { openTailscaleChannel, serveTailscaleCommands } from '../scripts/tailscale-channel.js';

test('controls Tailscale through the helper and closes both sides together', async () => {
  const output = [];
  let helperClosed;
  const closed = new Promise((resolve) => { helperClosed = resolve; });
  let launcherClosed = 0;
  const channel = await openTailscaleChannel(async (port, token) => {
    // Un proceso ajeno que se adelanta sin la clave queda fuera del canal.
    const stranger = connect(port, '127.0.0.1', () => stranger.write('clave-incorrecta\n'));
    await once(stranger, 'close');
    serveTailscaleCommands(port, token, {
      status: () => ({ BackendState: 'Running' }),
      'serve-status': () => { throw new Error('Acceso denegado'); },
      funnel: (report) => {
        report('Enlace disponible');
        return new Promise(() => {});
      },
    }, helperClosed);
  }, { onOutput: (text) => output.push(text), onClose: () => { launcherClosed++; } });

  assert.deepEqual(await channel.request('status'), { BackendState: 'Running' });
  await assert.rejects(channel.request('serve-status'), /Acceso denegado/);
  await assert.rejects(channel.request('otro-programa'), /desconocido/);
  const funnel = assert.rejects(channel.request('funnel'), /Se cerró el asistente/);
  await channel.request('status');
  assert.deepEqual(output, ['Enlace disponible']);
  channel.close();
  await Promise.all([funnel, closed]);
  assert.equal(launcherClosed, 1);
});

test('reports a rejected Windows permission and a helper that never connects', async () => {
  const handlers = { onOutput() {}, onClose() {}, timeout: 50 };
  await assert.rejects(openTailscaleChannel(async () => { throw new Error('Permiso rechazado'); }, handlers), /Permiso rechazado/);
  await assert.rejects(openTailscaleChannel(async () => {}, handlers), /no se confirmó a tiempo/);
});
