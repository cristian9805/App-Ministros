# Ministros

Aplicación web instalable para coordinar los servicios de un equipo de adoración. El coordinador administra las canciones y proyecta la letra y los acordes. Los músicos se unen desde otro dispositivo y reciben los cambios en vivo.

## Probar en desarrollo

Requiere **Node.js 24** y npm. La lectura de archivos musicales utiliza componentes de Windows. El calendario, la proyección y la edición manual también funcionan cuando el servidor se ejecuta en Linux.

En una terminal, desde la raíz del proyecto:

```powershell
npm --prefix client ci
npm --prefix server ci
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
npm --prefix server ci
npm --prefix server run pilot:accounts
npm --prefix server run pilot:build
```

Conecta Tailscale y ejecuta `Iniciar-Ministros.cmd`. El lanzador abre el servidor y Tailscale Funnel. La página queda accesible desde el enlace HTTPS mientras el piloto está en ejecución. Pulsa Ctrl+C para detener ambos procesos del lanzador. El acceso a la aplicación requiere una cuenta.

En **Ajustes → Notificaciones de Chat**, cada persona puede activar o desactivar los avisos de su dispositivo. En iPhone o iPad con iOS o iPadOS 16.4 o posterior, abre primero Ministros desde su icono en la pantalla de inicio. El servidor guarda las claves de Web Push junto a la base del piloto. Conserva esa base al actualizar para mantener las suscripciones. Los avisos identifican al remitente y agrupan hasta tres mensajes recientes de esa persona.

Comparte la dirección HTTPS de Ministros. Desde el inicio de sesión, **Crea una cuenta** solicita el nombre, el usuario, cómo sirve la persona y la confirmación de contraseña. El ícono del ojo permite mostrar u ocultar lo escrito en cada campo. En el chat se usa el primer nombre. **Ajustes → Administrar miembros** muestra el nombre completo, el usuario, la función y los roles. El coordinador puede recibir un aviso de los nuevos registros si tiene notificaciones activas.

Tras registrarte desde el navegador, toca **Instalar app** y abre Ministros desde su icono. Si el permiso está pendiente, la pantalla de carga lo solicita y espera la decisión del usuario. Si el navegador requiere un toque, aparece **Activar notificaciones** en esa misma pantalla.

En **Ajustes → Administrar miembros**, los coordinadores pueden asignar el rol de músico o coordinador a cuentas del equipo sin privilegios de administrador. El permiso de administrador se puede combinar con cualquiera de los dos roles y solo un administrador puede concederlo, retirarlo, cambiar contraseñas o eliminar cuentas. La eliminación requiere confirmar el nombre de la persona en un diálogo. Cristian es el administrador principal y conserva el rol de coordinador. Cambiar la contraseña o eliminar una cuenta revoca sus sesiones. Los mensajes publicados permanecen en el chat.

Para habilitar Gemini en la lectura de imágenes, configura `GEMINI_API_KEY` en el entorno del servidor o en el archivo local `server/.env`. Con la clave configurada, las imágenes musicales se envían a Gemini para su lectura. La clave, las cuentas y los archivos de SQLite son locales a cada instalación.

La configuración de Nginx y systemd está en [deploy/README.md](deploy/README.md).

## Cómo estudiar el código

| Flujo | Empieza en | Continúa en |
| --- | --- | --- |
| Inicio de sesión y permisos | [client/src/LoginForm.jsx](client/src/LoginForm.jsx) | [server/src/app.js](server/src/app.js), [auth-store.js](server/src/auth-store.js), [session-http.js](server/src/session-http.js) |
| Registro, bienvenida e instalación | [client/src/RegisterForm.jsx](client/src/RegisterForm.jsx), [RegistrationWelcome.jsx](client/src/RegistrationWelcome.jsx) | [pwa-install.js](client/src/pwa-install.js), [App.jsx](client/src/App.jsx), [useChatNotifications.js](client/src/useChatNotifications.js) |
| Administración de miembros | [client/src/Settings.jsx](client/src/Settings.jsx), [MembersSettings.jsx](client/src/MembersSettings.jsx) | [server/src/app.js](server/src/app.js), [auth-store.js](server/src/auth-store.js) |
| Servicio, asistencia y proyección | [client/src/App.jsx](client/src/App.jsx), [useLiveService.js](client/src/useLiveService.js) | [server/src/service-store.js](server/src/service-store.js), [SongSheet.jsx](client/src/SongSheet.jsx) |
| Repertorio, orden y búsqueda | [client/src/ServiceSetlist.jsx](client/src/ServiceSetlist.jsx), [useSetlistDrag.js](client/src/useSetlistDrag.js) | [server/src/repertoire-store.js](server/src/repertoire-store.js) |
| Importación y vista previa | [client/src/SongEditor.jsx](client/src/SongEditor.jsx) | [song-import.js](server/src/song-import.js), [gemini-song-image.js](server/src/gemini-song-image.js), [lector de Windows](server/scripts/read-song-document.ps1) |
| Alineación manual de acordes | [client/src/ChordAlignment.jsx](client/src/ChordAlignment.jsx) | [chord-alignment.js](client/src/chord-alignment.js), [server/src/chords.js](server/src/chords.js) |
| Tono y capo | [client/src/ChoiceGrid.jsx](client/src/ChoiceGrid.jsx), [CapoSelect.jsx](client/src/CapoSelect.jsx) | [client/src/SongSheet.jsx](client/src/SongSheet.jsx), [server/src/chords.js](server/src/chords.js) |
| Eventos, portadas y recordatorios | [client/src/EventCalendar.jsx](client/src/EventCalendar.jsx) | [server/src/calendar-store.js](server/src/calendar-store.js), [calendar-export.js](client/src/calendar-export.js) |
| Navegación y animaciones | [client/src/QuickNav.jsx](client/src/QuickNav.jsx), [navigation.js](client/src/navigation.js) | [motion.js](client/src/motion.js), [App.css](client/src/App.css), [useSetlistDrag.js](client/src/useSetlistDrag.js) |
| Pantalla completa y reconexión | [client/src/SongSheet.jsx](client/src/SongSheet.jsx) | [screen-wake-lock.js](client/src/screen-wake-lock.js), [useLiveService.js](client/src/useLiveService.js) |
| Chat, mensajes sin leer y avisos | [client/src/GroupChat.jsx](client/src/GroupChat.jsx), [Settings.jsx](client/src/Settings.jsx) | [chat-store.js](server/src/chat-store.js), [chat-push.js](server/src/chat-push.js), [sw.js](client/public/sw.js) |
| App instalable | [client/public/manifest.webmanifest](client/public/manifest.webmanifest) | [client/src/main.jsx](client/src/main.jsx), [client/public/sw.js](client/public/sw.js) |

### Conceptos del proyecto

- **Sincronización.** El coordinador envía órdenes por HTTP. El servidor guarda los cambios en SQLite y envía el estado autorizado a cada dispositivo mediante Server-Sent Events. Los músicos se incorporan automáticamente al servicio. Si el canal se corta, el visor conserva la última canción recibida mientras la app siga abierta. En pantalla completa avisa que está reconectando. Cuando llega un estado nuevo, muestra la canción vigente del coordinador y reutiliza las filas si la canción, su revisión, el tono y el capo coinciden.
- **Visor.** El coordinador y los músicos pueden ampliar la canción al área visible. El visor intenta usar la pantalla completa del navegador y mantener la pantalla encendida cuando el dispositivo lo permite. Al cerrar el visor se libera esa solicitud. La letra se muestra en negrita y los acordes en azul, con espaciado monoespaciado para conservar la alineación.
- **Edición musical.** El repertorio acepta acordes entre corchetes y hojas importadas con columnas de texto. La transposición conserva las posiciones relativas, la letra y los bajos de acordes invertidos. Con capo, las posiciones escritas bajan los semitonos necesarios para que la canción suene en el tono elegido. La tonalidad se muestra abreviada, por ejemplo `A` o `Am`. Los ajustes de tono y capo en vivo duran hasta el cambio de canción.
- **Importación.** El editor recibe un borrador con la letra, los acordes y los datos detectados de la canción. Si Gemini está configurado, compara dos lecturas. El servidor conserva la primera cuando la segunda pierde acordes o desordena una hoja de varias columnas. Cuando Windows devuelve coordenadas, el importador puede usarlas para acercar la posición de los acordes a la letra de la foto. Windows lee DOCX y PDF, y también puede leer imágenes si Gemini no completa la lectura. Guardar la canción y añadirla a la lista son parte de la misma transacción.
- **Ajuste de acordes.** En el editor, abre **Alinear acordes** y arrastra un acorde hasta la letra donde debe empezar. También puedes seleccionar el acorde y tocar la letra, o desplazarlo con las flechas del teclado. El editor evita que se encimen los acordes y conserva el cambio en el borrador hasta guardarlo. **Tono** y **Capo** abren una cuadrícula que se cierra al elegir una opción, tocar fuera o usar el control de cierre del dispositivo cuando está disponible.
- **Eventos.** El calendario es visible para todo el grupo, incluidas las cuentas nuevas, y muestra primero el próximo evento. El coordinador administra los eventos y elige los recordatorios para el calendario del teléfono. El archivo de Apple contiene los avisos elegidos y en Google Calendar se confirman al guardar. El servicio se inicia desde Inicio y usa la lista general de Canciones.
- **Portadas.** El navegador reconoce JPEG, PNG, WebP, HEIC, HEIF y AVIF por los bytes del archivo y reduce la foto antes de subirla. El decodificador [heic-to](https://github.com/hoppergee/heic-to) se carga cuando el navegador necesita ayuda para abrir un archivo HEIF o AVIF. Si la portada del próximo evento es pequeña, el servidor la envía dentro de la respuesta del calendario. Las demás se descargan al acercarse a la zona visible.

- **Chat del equipo.** SQLite conserva la conversación y el canal en vivo avisa cuando llegan mensajes. El menú indica cuántos hay sin leer y al abrir el chat se marca el punto donde empieza esa lectura. Cada cuenta nueva ve los mensajes enviados desde su registro, incluida la bienvenida automática de Ministros que recuerda que todo el grupo puede leer el chat. La opción **Vaciar chat** oculta el historial anterior para esa cuenta.
- **Arranque y navegación.** La pantalla de arranque se muestra durante al menos dos segundos mientras se verifica la sesión. Para una sesión válida en la app instalada, la solicitud de notificaciones empieza en esa misma pantalla cuando el permiso está pendiente. El tiempo de carga y la respuesta del sistema se esperan por separado. Si la solicitud automática termina sin decisión o falla, aparece el botón para reintentar. El tema elegido se guarda en el dispositivo. El tema claro usa superficies verde salvia con degradados. Los diálogos, el reordenamiento y las entradas del chat respetan la configuración **Reducir movimiento**.
- **Roles y sesiones.** SQLite conserva el rol del equipo y el permiso de administrador en campos separados. El servidor agrega los campos necesarios al abrir una base anterior y reconoce a la cuenta `cristian` como administrador principal. Las operaciones de miembros verifican los permisos en el servidor. Un cambio de rol se comunica por el canal en vivo y la interfaz se ajusta a los permisos actuales. Al eliminar una cuenta, el servidor retira su acceso, credenciales y suscripciones. Conserva el identificador necesario para que el historial de chat siga funcionando.

## Verificar cambios

```powershell
npm --prefix server test
npm --prefix client run lint
npm --prefix client run build
```

Las pruebas del servidor usan bases aisladas. Cubren cuentas, permisos, servicio en vivo, repertorio, transposición, importación, calendario y chat. También comprueban la reutilización del visor y simulan la recepción de notificaciones web.

Antes de publicar, usa una cuenta de prueba para registrar, instalar y abrir Ministros desde su icono en un teléfono. Comprueba la bienvenida, el permiso de notificaciones y el ingreso para ambas respuestas del aviso. Desde una cuenta administradora, confirma que cancelar la eliminación conserva al miembro y que cambiar el rol actualiza sus permisos. Prueba una importación y el ajuste de un acorde antes de guardarla.

En Git se incluyen los archivos fuente, los recursos públicos y ambos `package-lock.json`. `.gitignore` excluye `server/.env`, las bases de datos, `node_modules` y `client/dist`. La compilación vuelve a generar `client/dist` en el equipo donde se ejecuta el proyecto.
