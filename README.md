# Ministros de Adoración

Aplicación web instalable para coordinar los servicios de un equipo de adoración. El coordinador administra las canciones y proyecta la letra y los acordes. Los músicos se unen desde otro dispositivo y reciben los cambios en vivo.

## Probar en desarrollo

Requiere **Node.js 24** y npm. La lectura de archivos musicales utiliza componentes de Windows. El calendario, la proyección y la edición manual también funcionan cuando el servidor se ejecuta en Linux.

En una terminal, desde la raíz del proyecto:

```powershell
npm --prefix client ci
npm --prefix server run accounts:setup
npm --prefix server run dev
```

Guarda las claves iniciales que se muestran al crear las cuentas. En otra terminal:

```powershell
npm --prefix client run dev
```

Abre la URL local que indique Vite. El frontend reenvía las solicitudes de la API al servidor Node del puerto 3001.

## Ejecutar el piloto en Windows

Para preparar una instalación nueva con Tailscale, crea las cuentas de la base del piloto y compila el frontend:

```powershell
npm --prefix client ci
npm --prefix server run pilot:accounts
npm --prefix server run pilot:build
```

Conecta Tailscale y ejecuta `Iniciar-Ministros.cmd`. El lanzador abre el servidor y Tailscale Funnel. La página queda accesible desde el enlace HTTPS mientras el piloto está en ejecución. Pulsa Ctrl+C para detener ambos procesos del lanzador. El acceso a la aplicación requiere una cuenta.

Para habilitar Gemini en la lectura de imágenes, configura `GEMINI_API_KEY` en el entorno del servidor o en el archivo local `server/.env`. Con la clave configurada, las imágenes musicales se envían a Gemini para su lectura. La clave, las cuentas y los archivos de SQLite son locales a cada instalación.

La configuración de Nginx y systemd está en [deploy/README.md](deploy/README.md).

## Cómo estudiar el código

| Flujo | Empieza en | Continúa en |
| --- | --- | --- |
| Inicio de sesión y permisos | [client/src/LoginForm.jsx](client/src/LoginForm.jsx) | [server/src/app.js](server/src/app.js), [auth-store.js](server/src/auth-store.js), [session-http.js](server/src/session-http.js) |
| Servicio, asistencia y proyección | [client/src/App.jsx](client/src/App.jsx), [useLiveService.js](client/src/useLiveService.js) | [server/src/service-store.js](server/src/service-store.js), [SongSheet.jsx](client/src/SongSheet.jsx) |
| Repertorio, orden y búsqueda | [client/src/ServiceSetlist.jsx](client/src/ServiceSetlist.jsx), [useSetlistDrag.js](client/src/useSetlistDrag.js) | [server/src/repertoire-store.js](server/src/repertoire-store.js) |
| Importación y vista previa | [client/src/SongEditor.jsx](client/src/SongEditor.jsx) | [song-import.js](server/src/song-import.js), [gemini-song-image.js](server/src/gemini-song-image.js), [lector de Windows](server/scripts/read-song-document.ps1) |
| Acordes, tono y capo | [server/src/chords.js](server/src/chords.js) | [client/src/SongSheet.jsx](client/src/SongSheet.jsx) |
| Eventos, portadas y recordatorios | [client/src/EventCalendar.jsx](client/src/EventCalendar.jsx) | [server/src/calendar-store.js](server/src/calendar-store.js), [calendar-export.js](client/src/calendar-export.js) |
| App instalable | [client/public/manifest.webmanifest](client/public/manifest.webmanifest) | [client/src/main.jsx](client/src/main.jsx), [client/public/sw.js](client/public/sw.js) |

### Conceptos del proyecto

- **Sincronización.** El coordinador envía órdenes por HTTP. El servidor guarda los cambios en SQLite y envía el estado autorizado a cada dispositivo mediante Server-Sent Events. Los músicos convocados se incorporan automáticamente al servicio y reciben la canción. Al reconectarse recibe el estado actual.
- **Edición musical.** El repertorio acepta acordes entre corchetes y hojas importadas con columnas de texto. La transposición conserva las posiciones relativas, la letra y los bajos de acordes invertidos. Con capo, las posiciones escritas bajan los semitonos necesarios para que la canción suene en el tono elegido.
- **Importación.** El editor recibe un borrador para revisar antes de guardar. Si Gemini está configurado, hace una segunda lectura de la imagen. Windows lee DOCX y PDF, y también puede leer las imágenes si Gemini no completa la lectura.
- **Eventos.** La sección Eventos muestra primero el próximo evento. El coordinador elige los participantes y los recordatorios para el calendario del teléfono. El archivo de Apple contiene los avisos elegidos y en Google Calendar se confirman al guardar. En **Canciones del evento**, el coordinador prepara y guarda el repertorio. Los participantes pueden consultar las letras y los acordes. Al iniciar desde esa pantalla, el servicio usa una copia independiente y solo convoca a los participantes seleccionados.
- **Portadas.** El navegador reconoce JPEG, PNG, WebP, HEIC, HEIF y AVIF por los bytes del archivo y reduce la foto antes de subirla. El decodificador [heic-to](https://github.com/hoppergee/heic-to) se carga cuando el navegador necesita ayuda para abrir un archivo HEIF o AVIF. Si la portada del próximo evento es pequeña, el servidor la envía dentro de la respuesta del calendario. Las demás se descargan al acercarse a la zona visible.

- **Chat del equipo.** El coordinador y los músicos convocados pueden enviar mensajes. SQLite conserva la conversación y el canal en vivo avisa a los dispositivos cuando hay mensajes nuevos.

## Verificar cambios

```powershell
npm --prefix server test
npm --prefix client run lint
npm --prefix client run build
```

Las pruebas del servidor usan bases aisladas. Cubren cuentas, autorización, servicio en vivo, repertorio, transposición, importación y calendario.
