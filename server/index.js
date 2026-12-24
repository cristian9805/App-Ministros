// Entrada del servidor para desarrollo y para el despliegue en Ubuntu.
// No sincroniza con Firebase: eso lo hace el piloto, en scripts/start-private-pilot.js.

import { createApp } from './src/app.js';
import { configuredDatabase } from './src/database.js';

const production = process.env.NODE_ENV === 'production';
const database = configuredDatabase();

// Node escucha en la interfaz local. Vite y Nginx reenvían las rutas de la API.
const host = '127.0.0.1';
const port = 3001;
const app = createApp({ database, secureCookies: production || process.env.SESSION_COOKIE_SECURE === '1' });

app.listen(port, host, () => {
  console.log(`Servidor listo en http://${host}:${port}`);
});
