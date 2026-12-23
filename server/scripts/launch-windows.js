import { execFile, spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { privatePilotDatabase } from '../src/database.js';
import { updateClientBuild } from './client-build.js';
import { openTailscaleChannel } from './tailscale-channel.js';

const port = 3010;
const target = `http://127.0.0.1:${port}`;
const project = new URL('../../', import.meta.url);
const execute = promisify(execFile);
// La interfaz de Windows ayuda a conectar Tailscale. Un asistente elevado consulta su estado y maneja Funnel.
const tailscaleGui = join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Tailscale', 'tailscale-ipn.exe');

let app;
let tailscale;
let stopping = false;

// Se cierran los procesos de esta ejecución. Tailscale puede seguir conectado en Windows.
function stop() {
  if (stopping) return;
  stopping = true;
  tailscale?.close();
  app?.kill();
}

// Windows pide permiso solo para el asistente. El servidor hereda los permisos normales de esta ventana.
async function startElevatedHelper(port, token) {
  const quote = (value) => `'${value.replaceAll("'", "''")}'`;
  const helper = fileURLToPath(new URL('./tailscale-helper.js', import.meta.url));
  const command = `Start-Process -FilePath ${quote(process.execPath)} -ArgumentList ${quote(`"${helper}" ${port} ${token}`)} ` +
    '-Verb RunAs -WindowStyle Hidden -ErrorAction Stop';
  await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { windowsHide: true }).catch(() => {
    throw new Error('Tailscale necesita el permiso de administrador. Vuelve a abrir el lanzador y acepta el aviso de Windows.');
  });
}

// fltmc solo responde a un administrador.
function isElevated() {
  return spawnSync('fltmc.exe', [], { stdio: 'ignore', windowsHide: true }).status === 0;
}

async function health() {
  const response = await fetch(target + '/api/health', { signal: AbortSignal.timeout(500) });
  return response;
}

async function connectTailscale() {
  let state = await tailscale.request('status');
  if (state.BackendState === 'Running') return state;
  if (!existsSync(tailscaleGui)) throw new Error(`Abre Tailscale en Windows. No se encontró ${tailscaleGui}.`);

  // La ventana de Tailscale queda separada del lanzador para que el usuario pueda conectarse.
  const gui = spawn(tailscaleGui, [], { detached: true, stdio: 'ignore' });
  let launchError;
  gui.once('error', (error) => { launchError = error; });
  gui.unref();
  console.log('Conecta Tailscale desde su icono junto al reloj. El lanzador esperará hasta 60 segundos.');

  const deadline = Date.now() + 60_000;
  while (!stopping && Date.now() < deadline) {
    await delay(1000);
    if (stopping) return;
    if (launchError) throw new Error(`No se pudo abrir Tailscale: ${launchError.message}`);
    state = await tailscale.request('status');
    if (state.BackendState === 'Running') return state;
  }
  if (!stopping) throw new Error('Tailscale no se conectó. Conéctalo desde su icono y vuelve a abrir el lanzador.');
}

// Si la compilación falla, el equipo sigue usando la última versión que funcionó.
async function prepareClient() {
  console.log('Buscando cambios en la app. Si los hay, se compilan antes de abrir.');
  try {
    const updated = await updateClientBuild(fileURLToPath(project));
    console.log(updated ? 'La app se actualizó con los últimos cambios.' : 'La app ya estaba al día.');
  } catch (error) {
    if (stopping) return;
    console.error(`No se pudieron compilar los últimos cambios. Se abrirá la versión anterior.\n${error.stderr?.trim() || error.message}`);
  }
  if (!existsSync(new URL('client/dist/index.html', project))) {
    throw new Error('No hay una versión compilada de la app. Ejecuta npm run pilot:build en server.');
  }
}

async function launch() {
  // El lanzador reutiliza la base existente.
  if (!existsSync(privatePilotDatabase)) {
    throw new Error(`No se encontró la base del piloto en:\n${privatePilotDatabase}\nAbre Iniciar-Ministros.cmd desde la carpeta del proyecto que usaste para el piloto.`);
  }

  if (isElevated()) {
    console.warn('Esta ventana tiene permisos de administrador y el servidor también los tendrá. Para evitarlo, abre Iniciar-Ministros.cmd con doble clic.');
  }
  console.log('Acepta el aviso de Windows para que el lanzador pueda controlar Tailscale.');
  tailscale = await openTailscaleChannel(startElevatedHelper, {
    onOutput: (text) => process.stdout.write(text),
    onClose() {
      if (stopping) return;
      console.error('Se cerró el control de Tailscale. Se está cerrando la app.');
      process.exitCode = 1;
      stop();
    },
  });
  if (stopping) return tailscale.close();

  const state = await connectTailscale();
  if (stopping) return;
  const hostname = state.Self?.DNSName?.replace(/\.$/, '');
  if (state.BackendState !== 'Running' || !hostname?.endsWith('.ts.net')) {
    throw new Error('Conecta Tailscale en esta PC y comprueba que tenga un nombre .ts.net.');
  }

  // Se comprueba tanto la configuración persistente como la activa en primer plano.
  const config = await tailscale.request('serve-status');
  const publishing = (settings) => Boolean(settings?.TCP?.['443'] || settings?.Web?.[`${hostname}:443`]);
  if (publishing(config) || Object.values(config?.Foreground ?? {}).some(publishing)) {
    throw new Error('Ya hay un Serve o Funnel activo en el puerto HTTPS 443. Detén ese comando antes de abrir el lanzador.');
  }
  if (await health().catch(() => null)) throw new Error('Ya hay un servidor en el puerto 3010. Detén el arranque anterior.');

  // Se compila cuando ya se sabe que no hay otro servidor usando la versión publicada.
  await prepareClient();
  if (stopping) return;

  const origin = `https://${hostname}`;
  app = spawn(process.execPath, [fileURLToPath(new URL('./start-private-pilot.js', import.meta.url)), origin], {
    stdio: 'inherit',
  });
  app.once('error', (error) => {
    console.error(error.message);
    process.exitCode = 1;
    stop();
  });
  app.once('exit', () => {
    if (stopping) return;
    console.error('La app se detuvo. Se está cerrando Funnel.');
    process.exitCode = 1;
    stop();
  });

  // Funnel se abre después de que Node confirme que puede responder en el puerto local.
  let ready = false;
  for (let attempt = 0; attempt < 24 && !stopping; attempt++) {
    const response = await health().catch(() => null);
    if (response?.ok && (await response.json().catch(() => null))?.ok === true) {
      ready = true;
      break;
    }
    await delay(250);
  }
  if (stopping) return;
  if (!ready) throw new Error('La app no respondió en el puerto 3010.');

  console.log('Pulsa Ctrl+C al terminar para detener la app y el enlace.');
  // Funnel permanece abierto en el asistente durante el uso del lanzador. Esta espera termina cuando se cierra.
  const code = await tailscale.request('funnel');
  if (stopping) return;
  if (code !== 0) process.exitCode = 1;
  stop();
}

function interrupt() {
  stop();
  // Mientras Windows espera la respuesta al permiso todavía no hay procesos que cerrar.
  if (!tailscale) process.exit();
}

process.on('SIGINT', interrupt);
process.on('SIGBREAK', interrupt);
launch().catch((error) => {
  // Al detener el lanzador, el canal se cierra con solicitudes en curso.
  if (stopping) return;
  console.error(error.message);
  process.exitCode = 1;
  stop();
});
