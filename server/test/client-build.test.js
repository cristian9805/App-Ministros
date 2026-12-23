import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { updateClientBuild } from '../scripts/client-build.js';

test('builds the client only after a change and keeps the published app when a build fails', async (t) => {
  const project = await mkdtemp(join(tmpdir(), 'ministros-build-'));
  t.after(() => rm(project, { recursive: true, force: true }));
  const client = join(project, 'client');
  const source = join(client, 'src', 'App.jsx');
  for (const folder of ['src', 'public']) await mkdir(join(client, folder), { recursive: true });
  await mkdir(join(project, 'shared'));
  for (const file of [source, join(client, 'index.html'), join(client, 'vite.config.js')]) await writeFile(file, '');

  let builds = 0;
  const build = async (_client, output) => {
    await mkdir(output, { recursive: true });
    await writeFile(join(output, 'index.html'), `versión ${++builds}`);
  };
  const read = (folder) => readFile(join(client, folder, 'index.html'), 'utf8');
  const edit = () => {
    const later = new Date(Date.now() + 5000);
    return utimes(source, later, later);
  };

  assert.equal(await updateClientBuild(project, build), true);
  assert.equal(await read('dist'), 'versión 1');
  assert.equal(await updateClientBuild(project, build), false);
  assert.equal(builds, 1);

  await edit();
  await assert.rejects(updateClientBuild(project, async () => { throw new Error('Error de sintaxis'); }), /Error de sintaxis/);
  assert.equal(await read('dist'), 'versión 1');

  assert.equal(await updateClientBuild(project, build), true);
  assert.equal(await read('dist'), 'versión 2');
  assert.equal(await read('dist-previous.local'), 'versión 1');
});
