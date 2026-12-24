import { connect, createServer } from 'node:net';

// La instancia abierta escucha en un canal local. Abrir otra o usar «Iniciar-Ministros.cmd detener» la cierra por ahí.
export function stopRunning(address) {
  return new Promise((resolve, reject) => {
    const socket = connect(address, () => socket.write('detener'));
    let connected = false;
    socket.once('connect', () => { connected = true; });
    socket.once('error', (error) => {
      if (connected || ['ENOENT', 'ECONNREFUSED'].includes(error.code)) return;
      reject(error);
    });
    // El canal se cierra cuando la otra instancia terminó.
    socket.resume();
    socket.once('close', () => resolve(connected));
  });
}

// Atiende el canal local. Cualquier dato recibido pide cerrar la app.
export function listenForStop(address, onStop) {
  return new Promise((resolve, reject) => {
    const server = createServer((socket) => {
      socket.on('error', () => {});
      socket.once('data', onStop);
    });
    server.once('error', reject);
    server.listen(address, () => resolve(server));
  });
}
