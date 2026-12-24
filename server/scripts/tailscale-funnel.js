// Consulta Tailscale y abre o cierra el enlace público (Funnel) del piloto.

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execute = promisify(execFile);

// Ejecuta Tailscale con los permisos normales de la cuenta que está conectada en Windows.
export async function runTailscale(...args) {
  const installed = join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Tailscale', 'tailscale.exe');
  try {
    const { stdout } = await execute(existsSync(installed) ? installed : 'tailscale.exe', args, {
      windowsHide: true, timeout: 20_000,
    });
    return stdout;
  } catch (error) {
    throw new Error(`Tailscale no respondió: ${(error.stderr || error.stdout || error.message).trim()}`);
  }
}

// Devuelve el nombre .ts.net de esta PC cuando Tailscale está conectado.
export async function tailscaleHostname(run = runTailscale) {
  const status = JSON.parse(await run('status', '--json', '--peers=false'));
  if (status.BackendState !== 'Running') throw new Error('Tailscale no está conectado. Conéctalo desde su icono junto al reloj.');
  const hostname = status.Self?.DNSName?.replace(/\.$/, '');
  if (!hostname?.endsWith('.ts.net')) throw new Error('Tailscale no tiene un nombre .ts.net en esta PC.');
  return hostname;
}

// El enlace queda guardado en Tailscale. Solo se cambia si falta y nunca reemplaza el de otro programa.
export async function openFunnel(hostname, target, run = runTailscale) {
  const address = `${hostname}:443`;
  const config = JSON.parse(await run('serve', 'status', '--json'));
  const web = config?.Web?.[address];
  const ours = web?.Handlers?.['/']?.Proxy === target;
  if ((web || config?.TCP?.['443']) && !ours) throw new Error('Tailscale ya publica otro programa en el puerto HTTPS 443.');
  if (ours && config.AllowFunnel?.[address]) return;
  await run('funnel', '--bg', '--yes', target);
}

export async function closeFunnel(run = runTailscale) {
  await run('funnel', '--https=443', 'off');
}
