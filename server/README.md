# Servidor de Ministros

Referencia técnica del servidor. La instalación y el uso de la app están en el [README principal](../README.md).

El servidor usa el módulo HTTP y la base SQLite que incluye Node.js 24. Su único paquete es `web-push`, para las notificaciones. Escucha solo en `127.0.0.1`: Vite, Tailscale o Nginx reenvían las solicitudes de los navegadores.

## Dos formas de abrirlo

| | Desarrollo y Ubuntu | Piloto de Windows |
| --- | --- | --- |
| Entrada | [index.js](index.js) | [scripts/start-private-pilot.js](scripts/start-private-pilot.js), que abre [run-background.js](scripts/run-background.js) |
| Puerto | 3001 | 3010 |
| Base | `data/ministros.sqlite`, o la de `MINISTROS_DATABASE` | `data/piloto-privado.sqlite` |
| Cliente | Lo entrega Vite o Nginx | Lo entrega [pilot-frontend.js](src/pilot-frontend.js) |
| Firebase | No se conecta | Se conecta si existe la llave |

## Variables de entorno

| Variable | Uso |
| --- | --- |
| `GEMINI_API_KEY` | Clave para leer imágenes con Gemini. También se puede guardar en `server/.env`, que solo se usa para esta clave. |
| `MINISTROS_DATABASE` | Ruta de la base en desarrollo y Ubuntu. En producción es obligatoria, absoluta y distinta de la base de desarrollo. |
| `NODE_ENV=production` | Exige `MINISTROS_DATABASE` y limita la cookie de sesión a HTTPS. |
| `SESSION_COOKIE_SECURE=1` | Limita la cookie a HTTPS sin activar el resto del modo de producción. |
| `MINISTROS_PUSH_CONTACT` | Contacto `https:` o `mailto:` que reciben los servicios de notificaciones. Sin él se usa la dirección de la app. |

## Archivos

| Archivo | Responsabilidad |
| --- | --- |
| [app.js](src/app.js) | Rutas, validación, permisos y avisos en vivo |
| [auth-store.js](src/auth-store.js), [session-http.js](src/session-http.js), [login-limiter.js](src/login-limiter.js) | Cuentas, sesiones, cookie y límite de intentos |
| [service-store.js](src/service-store.js), [repertoire-store.js](src/repertoire-store.js) | Servicio en vivo, canciones, lista del servicio y repertorio de hoy |
| [calendar-store.js](src/calendar-store.js) | Eventos y portadas |
| [chat-store.js](src/chat-store.js), [chat-push.js](src/chat-push.js) | Mensajes y notificaciones |
| [chords.js](src/chords.js) | Lectura, transposición y distribución de acordes |
| [song-import.js](src/song-import.js), [gemini-song-image.js](src/gemini-song-image.js), [image-alignment.js](src/image-alignment.js) | Importación de archivos y posición de los acordes en imágenes |
| [database.js](src/database.js) | Ubicación, apertura, respaldo y vaciado de la base |
| [cloud-sync.js](src/cloud-sync.js), [team-sync.js](src/team-sync.js), [song-sync.js](src/song-sync.js), [firestore.js](src/firestore.js) | Sincronización con Firebase |
| [song-transfer.js](src/song-transfer.js) | Traer canciones de otra base de Ministros |
| [demo.js](src/demo.js) | Identificadores de músicos de las primeras bases |

## API

Las respuestas son JSON, o `204` si no hay contenido. Los errores tienen la forma `{ "error": "mensaje" }`, con un texto que se puede mostrar a la persona. La sesión viaja en la cookie `ministros_session`. Los `POST` deben venir de la misma dirección que la app.

| Código | Significado |
| --- | --- |
| 400, 422 | La solicitud o alguno de sus datos no es válido |
| 401 | No hay una sesión activa |
| 403 | La cuenta no tiene permiso, o la solicitud viene de otra dirección |
| 404 | El elemento o la ruta no existe |
| 409 | Otra persona cambió los datos antes, o la acción no corresponde al estado actual |
| 413, 415 | El archivo es demasiado grande o su formato no se admite |
| 429 | Hay demasiados intentos o demasiadas operaciones a la vez |
| 503 | Falta la conexión con Firebase o la dirección HTTPS |

En la columna de acceso, **equipo** incluye a los coordinadores y a los músicos convocados. Un administrador siempre es también coordinador.

### Cuenta y miembros

| Ruta | Acceso | Uso |
| --- | --- | --- |
| `GET /api/health` | Público | Comprueba que el servidor responde |
| `POST /api/login`, `/api/register`, `/api/logout` | Público | Ingreso, registro y cierre de sesión |
| `GET /api/session` | Sesión | Datos de la persona y sus permisos. Renueva la cookie |
| `GET`, `POST /api/profile` | Sesión | Perfil completo. `POST` cambia o quita la foto |
| `GET /api/members` | Coordinador | Miembros y qué se puede cambiar en cada uno |
| `POST /api/members/update` | Administrador | Cambia juntos el rol, el servicio musical y la contraseña |
| `POST /api/members/access` | Administrador | Cambia solo el rol |
| `POST /api/members/position`, `/password`, `/delete` | Administrador | Cambia el servicio musical, la contraseña o elimina la cuenta |
| `POST /api/settings/countdown` | Administrador | Duración de la cuenta regresiva |
| `POST /api/settings/song-parts` | Administrador | Activa o desactiva los botones de partes con `enabled` |
| `POST /api/settings/song-highlight` | Administrador | Cambia el parpadeo de la parte señalada. `dark` y `light` llevan `color`, `intensity`, `blinks` y `speed` |

### Servicio en vivo

| Ruta | Acceso | Uso |
| --- | --- | --- |
| `GET /api/events` | Sesión | Canal de avisos en vivo |
| `POST /api/service/start`, `/end` | Coordinador | Inicia o finaliza el servicio |
| `POST /api/service/join` | Músico convocado | Registra la asistencia |
| `POST /api/service/song` | Coordinador | Proyecta una canción de la lista |
| `POST /api/service/countdown`, `/cancel-countdown` | Coordinador | Programa la próxima canción o cancela el envío |
| `POST /api/service/tone`, `/capo`, `/reset-song` | Coordinador | Ajustes en vivo de la canción en pantalla |
| `POST /api/service/part` | Coordinador | Lleva a los demás dispositivos a una parte del popurrí en pantalla. `part` es su posición desde 0 y `origin` identifica al dispositivo que envía. No se guarda. Con los botones de partes activos recibe `row`, la fila de la hoja donde empieza la parte. Esa parte queda señalada en memoria hasta cambiar o editar la canción |
| `GET /api/service/songs/:id` | Equipo | Canción de la lista. Admite `capo` y `tone` para una vista personal |

Excepto `start`, las órdenes incluyen `serviceId`, para que una pestaña antigua no cambie el servicio siguiente.

### Canciones

| Ruta | Acceso | Uso |
| --- | --- | --- |
| `POST /api/repertoire/import?format=` | Coordinador | Lee un archivo `docx`, `pdf`, `png` o `jpg` de hasta 10 MB y devuelve un borrador. No guarda |
| `POST /api/repertoire/preview` | Coordinador | Vista previa. Con `rescan` vuelve a buscar los acordes |
| `POST /api/repertoire/imports/:id` | Coordinador | Guarda una canción nueva y la añade a la lista. Repetir el mismo `id` no la duplica |
| `GET`, `POST /api/repertoire/songs/:id` | Coordinador | Lee o edita una canción. `pad` es la nota del pad de fondo, o vacío para proponerla. Si no llega, se conserva |
| `POST /api/repertoire/songs/:id/delete` | Coordinador | Elimina una canción del repertorio |
| `POST /api/repertoire/setlist` | Coordinador | Guarda el orden de la lista del servicio |
| `POST /api/repertoire/today` | Coordinador | Repertorio de hoy. Con `songId` e `included` agrega o quita una canción de la lista del servicio. Con `songIds` y `revision` guarda el orden completo |

### Calendario

| Ruta | Acceso | Uso |
| --- | --- | --- |
| `GET /api/calendar` | Equipo | Todos los eventos |
| `GET /api/calendar/:id/cover` | Equipo | Portada de un evento |
| `POST /api/calendar`, `/api/calendar/:id`, `/api/calendar/:id/delete` | Coordinador | Crea, edita o elimina un evento |

### Chat

| Ruta | Acceso | Uso |
| --- | --- | --- |
| `GET /api/chat` | Equipo | Últimos mensajes. Admite uno de estos parámetros: `before`, `after`, `unreadAfter` o `countAfter` |
| `POST /api/chat` | Equipo | Envía un mensaje. `clientId` evita duplicarlo si se reintenta |
| `POST /api/chat/messages/:id/edit`, `/hide`, `/delete` | Equipo | Edita, oculta para la cuenta o elimina para todos. Un administrador puede eliminar cualquier mensaje |
| `POST /api/chat/clear` | Equipo | Oculta el historial para la cuenta. Con `everyone`, un administrador lo elimina para todos |
| `POST /api/chat/lifetime` | Administrador | Duración de los mensajes temporales en `minutes`: 5, 60, 1440 (un día), 10080, 20160, 43200, 259200 o 525600. Con 0 se desactivan. Borra enseguida los vencidos |
| `GET /api/chat/avatars/:id` | Equipo | Foto del autor de un mensaje |
| `GET`, `POST /api/chat/notifications` | Equipo | Clave pública y suscripción del dispositivo: `enable`, `reconcile`, `status` o `disable` |

## Avisos en vivo

`GET /api/events` mantiene un canal Server-Sent Events. Al conectarse, cada dispositivo recibe el estado completo que le corresponde.

| Evento | Contenido |
| --- | --- |
| Sin nombre | Estado del servicio, con la canción transpuesta, la lista y el repertorio que puede ver la persona |
| `heartbeat` | Señal cada 15 segundos. Su ausencia indica un canal cortado |
| `account-access` | Datos y permisos de la cuenta |
| `chat` | Número del último mensaje recibido |
| `chat-change` | Se editó, ocultó, eliminó o venció un mensaje. La app vuelve a leer los que muestra |
| `chat-history` | Último mensaje oculto al vaciar el chat |
| `song-part` | El coordinador tocó una parte de la canción. La app se desplaza a ella, salvo en el dispositivo que lo envió. Con `row`, también la resalta, y el estado del servicio la repite en `part` |
| `calendar` | Cambiaron los eventos. La app los vuelve a consultar |

## Base de datos

Cada módulo crea sus tablas al abrir la app y añade las columnas que falten en una base anterior. No hay un paso de migración aparte.

| Tablas | Módulo | En Firebase |
| --- | --- | --- |
| `accounts`, `invited_members` | auth-store.js | `usuarios` |
| `sessions` | auth-store.js | No |
| `repertoire` | repertoire-store.js | `canciones` |
| `service_setlist`, `today_setlist` | repertoire-store.js | `listas/servicio` y `listas/hoy` |
| `calendar_events` | calendar-store.js | `eventos` |
| `group_chat_messages` | chat-store.js | `mensajes` |
| `group_chat_hidden_messages`, `group_chat_history` | chat-store.js | Dentro de `mensajes` y `usuarios` |
| `projection_settings` | service-store.js | `ajustes/general` |
| `song_part_settings` | service-store.js | `ajustes/partes-de-cancion` |
| `song_highlight_settings` | service-store.js | `ajustes/resaltado-de-partes` |
| `chat_settings` | chat-store.js | `ajustes/mensajes-temporales` |
| `services`, `service_attendance`, `service_tones` | service-store.js | No |
| `chat_push_identity`, `chat_push_devices` | chat-push.js | No |
| `cloud_links`, `cloud_state` | cloud-sync.js | No. Recuerdan qué se sincronizó |

El documento `sistema/reinicio` de Firestore registra la última vez que se vaciaron los datos. No lo borres.

Las columnas `participant_ids` y `cover_thumbnail` de `calendar_events` y la tabla `service_events` vienen de versiones anteriores. Se conservan para que las bases existentes sigan funcionando.

## Archivos que ya no se usan

Se pueden eliminar. Nada de la app actual los ejecuta:

- `scripts/autostart-windows.ps1`, `scripts/launch-windows.js`, `scripts/tailscale-channel.js`, `scripts/tailscale-helper.js` y su prueba `test/tailscale-channel.test.js`: el arranque anterior. Lo reemplazó `run-background.js`.
- `scripts/create-accounts.js` y `scripts/first-database.js`: creaban las primeras cuentas. Ya no funcionan porque dependen de un dato que se retiró de `demo.js`. Ahora la primera persona que se registra administra la app.
