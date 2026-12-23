import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { serveTailscaleCommands } from './tailscale-channel.js';

// Es el único proceso con permisos de administrador. Consulta Tailscale y mantiene Funnel abierto.
const target = 'http://127.0.0.1:3010';
const installed = join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Tailscale', 'tailscale.exe');
const tailscale = existsSync(installed) ? installed : 'tailscale.exe';
let funnel;

function query(...args) {
  const result = spawnSync(tailscale, args, { encoding: 'utf8', windowsHide: true, timeout: 8000 });
  if (result.status !== 0) {
    const detail = result.stderr?.trim() || result.error?.message;
    throw new Error(`No se pudo consultar Tailscale. Comprueba que esté conectado.\n${detail ?? ''}`);
  }
  return JSON.parse(result.stdout);
}

// Responde cuando Funnel termina. Mientras tanto, reenvía sus mensajes a la ventana del lanzador.
function openFunnel(report) {
  return new Promise((resolve, reject) => {
    funnel = spawn(tailscale, ['funnel', target], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    for (const stream of [funnel.stdout, funnel.stderr]) stream.setEncoding('utf8').on('data', report);
    funnel.once('error', reject);
    funnel.once('exit', resolve);
  });
}

const [port, token] = process.argv.slice(2);
serveTailscaleCommands(Number(port), token, {
  status: () => query('status', '--json'),
  'serve-status': () => query('serve', 'status', '--json'),
  funnel: openFunnel,
}, () => {
  // Al cerrar el lanzador, incluso desde la X de su ventana, también se cierra el enlace público.
  funnel?.kill();
  process.exit();
});
