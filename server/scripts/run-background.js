import { execFile, spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { privatePilotDatabase } from '../src/database.js';
import { listenForStop, stopRunning } from './background-control.js';
import { prepareClient } from './client-build.js';
import { createFirstDatabase } from './first-database.js';
import { closeFunnel, openFunnel, tailscaleHostname } from './tailscale-funnel.js';

// start-hidden.vbs ejecuta este archivo sin ventana. Todo lo que mostraría la consola va al registro.
const execute = promisify(execFile);
const project = fileURLToPath(new URL('../../', import.meta.url));
const pilot = fileURLToPath(new URL('./start-private-pilot.js', import.meta.url));
const hiddenStart = fileURLToPath(new URL('./start-hidden.vbs', import.meta.url));
const notice = fileURLToPath(new URL('./show-notice.vbs', import.meta.url));
const logFile = join(dirname(privatePilotDatabase), 'ministros.log');
const control = process.platform === 'win32' ? '\\\\.\\pipe\\ministros-piloto' : join(tmpdir(), 'ministros-piloto.sock');
const target = 'http://127.0.0.1:3010';
// Solo la PC con este nombre en Tailscale abre Ministros junto con Windows.
const serverName = 'ministros';
const maxLogSize = 1024 * 1024;
const firstDelay = 5_000;
const maxDelay = 60_000;

let app;
let stopping = false;

function log(text) {
  const message = String(text).trimEnd();
  if (!message) return;
  mkdirSync(dirname(logFile), { recursive: true });
  if (existsSync(logFile) && statSync(logFile).size > maxLogSize) {
    rmSync(`${logFile}.1`, { force: true });
    renameSync(logFile, `${logFile}.1`);
  }
  appendFileSync(logFile, `[${new Date().toLocaleString('es-CR')}] ${message}\n`);
}

// Sin consola, un problema que necesita atención se muestra en un aviso de Windows.
function warn(message) {
  log(message);
  if (process.platform !== 'win32') return;
  const child = spawn('wscript.exe', [notice, `${message}\n\nDetalles en ${logFile}`], { detached: true, stdio: 'ignore' });
  child.on('error', (error) => log(error.message));
  child.unref();
}

// El Bloc de notas permite copiar la clave inicial.
function showFile(path) {
  if (process.platform !== 'win32') return;
  const child = spawn('notepad.exe', [path], { detached: true, stdio: 'ignore' });
  child.on('error', (error) => log(error.message));
  child.unref();
}

// Después de git pull puede haber paquetes nuevos.
async function installPackages() {
  const npm = join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  for (const folder of [join(project, 'server'), join(project, 'client')]) {
    const installed = join(folder, 'node_modules', '.package-lock.json');
    if (existsSync(installed) && statSync(installed).mtimeMs >= statSync(join(folder, 'package-lock.json')).mtimeMs) continue;
    log(`Instalando los paquetes de ${folder}`);
    if (!existsSync(npm)) throw new Error(`No se encontró npm. Ejecuta npm --prefix "${folder}" ci.`);
    await execute(process.execPath, [npm, '--prefix', folder, 'ci'], { windowsHide: true, maxBuffer: 16 * 1024 * 1024 })
      .catch((error) => { throw new Error(`No se pudieron instalar los paquetes de ${folder}.\n${error.stderr?.trim() || error.message}`); });
  }
}

// La carpeta Inicio de Windows no requiere permisos de administrador.
async function startWithWindows(hostname) {
  if (process.platform !== 'win32' || hostname.split('.')[0] !== serverName) return;
  const shortcut = join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'Ministros.lnk');
  if (existsSync(shortcut)) return;
  await execute('wscript.exe', [hiddenStart, 'inicio'], { timeout: 15_000 })
    .then(() => log('Ministros abrirá junto con Windows.'))
    .catch((error) => log(`No se pudo agregar Ministros al inicio de Windows: ${error.message}`));
}

// Al encender la PC, Tailscale puede tardar en conectarse. Se avisa una vez y se sigue intentando.
async function keepTrying(action) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await action();
    } catch (error) {
      if (attempt === 12) warn(`${error.message}\n\nMinistros seguirá intentando.`);
      await delay(5000);
    }
  }
}

// Si la app se cae, vuelve a abrirse. La espera crece mientras siga fallando.
function runApp(origin, wait = firstDelay) {
  const startedAt = Date.now();
  // El canal IPC cierra la app si este proceso termina.
  app = spawn(process.execPath, [pilot, origin], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true });
  for (const stream of [app.stdout, app.stderr]) stream.setEncoding('utf8').on('data', log);
  app.on('message', ({ problem }) => problem && warn(problem));
  app.once('error', (error) => log(error.message));
  app.once('close', (code) => {
    if (stopping) return;
    const next = Date.now() - startedAt > maxDelay ? firstDelay : wait;
    log(`La app se detuvo (código ${code}). Se abrirá de nuevo en ${next / 1000} segundos.`);
    setTimeout(runApp, next, origin, Math.min(next * 2, maxDelay));
  });
}

function stop() {
  if (stopping) return;
  stopping = true;
  log('Ministros se cerró.');
  if (!app || app.exitCode !== null || app.signalCode !== null) process.exit();
  app.once('close', () => process.exit());
  app.kill();
}

async function start() {
  await stopRunning(control);
  // En Linux el canal deja un archivo si el proceso terminó de golpe. En Windows desaparece solo.
  if (process.platform !== 'win32') rmSync(control, { force: true });
  await listenForStop(control, stop);
  log('Abriendo Ministros.');

  if (await fetch(`${target}/api/health`, { signal: AbortSignal.timeout(1000) }).catch(() => null)) {
    throw new Error('Ministros ya está abierto en otra ventana. Ciérrala y vuelve a abrir Iniciar-Ministros.cmd.');
  }
  const passwordFile = await createFirstDatabase(privatePilotDatabase);
  if (passwordFile) {
    log(`No había datos en esta PC. Se creó una base nueva y la clave inicial está en ${passwordFile}`);
    showFile(passwordFile);
  }
  await installPackages();
  await prepareClient(project, { info: log, error: log });
  const hostname = await keepTrying(tailscaleHostname);
  runApp(`https://${hostname}`);
  await startWithWindows(hostname);
  await keepTrying(() => openFunnel(hostname, target));
  log(`Enlace público abierto en https://${hostname}`);
}

async function close() {
  await stopRunning(control);
  await closeFunnel();
  log('El enlace público está cerrado.');
}

(process.argv[2] === 'detener' ? close() : start()).catch((error) => {
  warn(error.message);
  // El aviso se abre en otro proceso antes de salir.
  setTimeout(() => process.exit(1), 500);
});
