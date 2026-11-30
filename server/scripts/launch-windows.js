import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { privatePilotDatabase } from '../src/database.js';

const port = 3010;
const target = `http://127.0.0.1:${port}`;
const project = new URL('../../', import.meta.url);
// La interfaz de Windows ayuda a conectar Tailscale. La CLI consulta su estado y maneja Funnel.
const tailscaleDirectory = join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Tailscale');
const installedTailscale = join(tailscaleDirectory, 'tailscale.exe');
const tailscaleGui = join(tailscaleDirectory, 'tailscale-ipn.exe');
const tailscale = existsSync(installedTailscale) ? installedTailscale : 'tailscale.exe';

let app;
let funnel;
let stopping = false;

// Se cierran los procesos de esta ejecución. Tailscale puede seguir conectado en Windows.
function stop() {
  if (stopping) return;
  stopping = true;
  funnel?.kill();
  app?.kill();
}

function tailscaleStatus(...args) {
  const result = spawnSync(tailscale, args, { encoding: 'utf8', windowsHide: true, timeout: 8000 });
  if (result.status !== 0) {
    const detail = result.stderr?.trim() || result.error?.message;
    throw new Error(`No se pudo consultar Tailscale. Comprueba que esté conectado. Si Windows deniega el acceso, ejecuta el lanzador como administrador.\n${detail ?? ''}`);
  }
  return JSON.parse(result.stdout);
}

async function health() {
  const response = await fetch(target + '/api/health', { signal: AbortSignal.timeout(500) });
  return response;
}

async function connectTailscale() {
  let state = tailscaleStatus('status', '--json');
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
    state = tailscaleStatus('status', '--json');
    if (state.BackendState === 'Running') return state;
  }
  if (!stopping) throw new Error('Tailscale no se conectó. Conéctalo desde su icono y vuelve a abrir el lanzador.');
}

async function launch() {
  // El lanzador reutiliza la base existente y comprueba que el frontend esté compilado.
  if (!existsSync(privatePilotDatabase)) {
    throw new Error(`No se encontró la base del piloto en:\n${privatePilotDatabase}\nAbre Iniciar-Ministros.cmd desde la carpeta del proyecto que usaste para el piloto.`);
  }
  if (!existsSync(new URL('client/dist/index.html', project))) {
    throw new Error('Compila primero la app con npm run pilot:build en server.');
  }

  const state = await connectTailscale();
  if (stopping) return;
  const hostname = state.Self?.DNSName?.replace(/\.$/, '');
  if (state.BackendState !== 'Running' || !hostname?.endsWith('.ts.net')) {
    throw new Error('Conecta Tailscale en esta PC y comprueba que tenga un nombre .ts.net.');
  }

  // Se comprueba tanto la configuración persistente como la activa en primer plano.
  const config = tailscaleStatus('serve', 'status', '--json');
  const publishing = (settings) => Boolean(settings?.TCP?.['443'] || settings?.Web?.[`${hostname}:443`]);
  if (publishing(config) || Object.values(config?.Foreground ?? {}).some(publishing)) {
    throw new Error('Ya hay un Serve o Funnel activo en el puerto HTTPS 443. Detén ese comando antes de abrir el lanzador.');
  }
  if (await health().catch(() => null)) throw new Error('Ya hay un servidor en el puerto 3010. Detén el arranque anterior.');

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
  // El proceso de Funnel permanece en primer plano durante el uso del lanzador.
  funnel = spawn(tailscale, ['funnel', target], { stdio: 'inherit' });
  funnel.once('error', (error) => {
    console.error(error.message);
    process.exitCode = 1;
    stop();
  });
  funnel.once('exit', (code) => {
    if (stopping) return;
    if (code !== 0) process.exitCode = 1;
    stop();
  });
}

process.on('SIGINT', stop);
process.on('SIGBREAK', stop);
launch().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
  stop();
});
