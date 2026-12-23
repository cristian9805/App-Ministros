import { randomBytes, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { connect, createServer } from 'node:net';
import { createInterface } from 'node:readline';

// El lanzador y el asistente de Tailscale intercambian un objeto JSON por línea en la interfaz local.
const localHost = '127.0.0.1';

function send(socket, message) {
  if (socket.writable) socket.write(JSON.stringify(message) + '\n');
}

function sameToken(received, expected) {
  const left = Buffer.from(String(received));
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

// Abre el canal en el lanzador, que trabaja sin permisos de administrador.
export async function openTailscaleChannel(startHelper, { onClose, onOutput, timeout = 120_000 }) {
  const token = randomBytes(32).toString('hex');
  const server = createServer();
  server.listen(0, localHost);
  await once(server, 'listening');

  let timer;
  try {
    const { socket, lines } = await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('El permiso para controlar Tailscale no se confirmó a tiempo.')), timeout);
      server.on('error', reject);
      server.on('connection', (socket) => {
        const lines = createInterface({ input: socket });
        socket.on('error', () => socket.destroy());
        lines.once('line', (line) => {
          // Solo el asistente que inició este lanzador conoce la clave.
          if (sameToken(line, token)) resolve({ socket, lines });
          else socket.destroy();
        });
      });
      startHelper(server.address().port, token).catch(reject);
    });

    const pending = new Map();
    let nextId = 0;
    lines.on('line', (line) => {
      const { id, output, result, error } = JSON.parse(line);
      if (output !== undefined) return onOutput(output);
      const request = pending.get(id);
      pending.delete(id);
      if (error !== undefined) request?.reject(new Error(error));
      else request?.resolve(result);
    });
    socket.on('close', () => {
      for (const { reject } of pending.values()) reject(new Error('Se cerró el asistente de Tailscale.'));
      pending.clear();
      onClose();
    });
    return {
      request(command) {
        return new Promise((resolve, reject) => {
          if (!socket.writable) return reject(new Error('Se cerró el asistente de Tailscale.'));
          const id = ++nextId;
          pending.set(id, { resolve, reject });
          send(socket, { id, command });
        });
      },
      close: () => socket.end(),
    };
  } finally {
    clearTimeout(timer);
    server.close();
  }
}

// Atiende el canal en el asistente elevado. Solo ejecuta los comandos que recibe en esta tabla.
export function serveTailscaleCommands(port, token, commands, onClose) {
  const socket = connect(port, localHost, () => socket.write(token + '\n'));
  socket.on('error', () => socket.destroy());
  socket.on('close', onClose);
  createInterface({ input: socket }).on('line', async (line) => {
    const { id, command } = JSON.parse(line);
    try {
      if (!Object.hasOwn(commands, command)) throw new Error('Comando de Tailscale desconocido.');
      const result = await commands[command]((output) => send(socket, { output }));
      send(socket, { id, result: result ?? null });
    } catch (error) {
      send(socket, { id, error: error.message });
    }
  });
}
