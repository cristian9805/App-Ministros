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

En **Ajustes → Notificaciones**, cada persona puede activar o desactivar los avisos de su dispositivo. En iPhone o iPad con iOS o iPadOS 16.4 o posterior, abre primero Ministros desde su icono en la pantalla de inicio. El servidor guarda las claves de Web Push junto a la base del piloto. Conserva esa base al actualizar para mantener las suscripciones. Los avisos identifican al remitente y agrupan hasta tres mensajes recientes de esa persona.

Comparte la dirección HTTPS de Ministros. Desde el inicio de sesión, **Crea una cuenta** solicita el nombre, el usuario, una opción de servicio musical y la confirmación de contraseña. El ícono del ojo permite mostrar u ocultar lo escrito en cada campo. En el chat se usa el primer nombre. **Ajustes → Miembros** muestra el nombre completo, el usuario, la función y los roles. El coordinador puede recibir un aviso de los nuevos registros si tiene notificaciones activas.

Tras registrarte desde el navegador, toca **Instalar app** y abre Ministros desde su icono. Si el permiso está pendiente, la pantalla de carga lo solicita y espera la decisión del usuario. Si el navegador requiere un toque, aparece **Activar notificaciones** en esa misma pantalla.

En **Ajustes → Miembros**, los coordinadores pueden asignar el rol de músico o coordinador a cuentas del equipo sin privilegios de administrador. El permiso de administrador se puede combinar con cualquiera de los dos roles y solo un administrador puede concederlo, retirarlo, cambiar contraseñas o eliminar cuentas. El lápiz dorado de cada miembro abre la ventana de edición. Los administradores pueden corregir allí el servicio musical. Tocar fuera de la ventana o pulsar Esc cierra la edición y descarta los cambios pendientes. **Guardar cambios** aplica juntos los cambios de servicio musical, roles y contraseña que permite la cuenta. Los campos de contraseña se dejan vacíos cuando no se quiere cambiar la clave. La eliminación requiere confirmar el nombre de la persona en un diálogo. Cristian es el administrador principal y conserva el rol de coordinador. Cambiar la contraseña o eliminar una cuenta revoca sus sesiones. Los mensajes publicados permanecen en el chat.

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
| Biblioteca de acordes | [client/src/ChordLibrary.jsx](client/src/ChordLibrary.jsx), [ChordDialog.jsx](client/src/ChordDialog.jsx) | [guitar-chords.js](client/src/guitar-chords.js), [PianoChord.jsx](client/src/PianoChord.jsx), [piano-chords.js](client/src/piano-chords.js) |
| Vista rápida y pulsación larga | [client/src/ServiceSetlist.jsx](client/src/ServiceSetlist.jsx), [SongDetails.jsx](client/src/SongDetails.jsx) | [motion.js](client/src/motion.js) |
| Perfil de usuario | [client/src/ProfileSettings.jsx](client/src/ProfileSettings.jsx), [image-thumbnail.js](client/src/image-thumbnail.js) | [server/src/auth-store.js](server/src/auth-store.js), [app.js](server/src/app.js) |
| Importación y vista previa | [client/src/SongEditor.jsx](client/src/SongEditor.jsx) | [song-import.js](server/src/song-import.js), [gemini-song-image.js](server/src/gemini-song-image.js), [lector de Windows](server/scripts/read-song-document.ps1) |
| Alineación manual de acordes | [client/src/ChordAlignment.jsx](client/src/ChordAlignment.jsx) | [chord-alignment.js](client/src/chord-alignment.js), [server/src/chords.js](server/src/chords.js) |
| Tono y capo | [client/src/ChoiceGrid.jsx](client/src/ChoiceGrid.jsx), [CapoSelect.jsx](client/src/CapoSelect.jsx), [GuitarSongSheet.jsx](client/src/GuitarSongSheet.jsx) | [server/src/app.js](server/src/app.js), [service-store.js](server/src/service-store.js), [chords.js](server/src/chords.js) |
| Eventos, portadas y recordatorios | [client/src/EventCalendar.jsx](client/src/EventCalendar.jsx), [useLiveService.js](client/src/useLiveService.js) | [server/src/app.js](server/src/app.js), [calendar-store.js](server/src/calendar-store.js), [calendar-export.js](client/src/calendar-export.js) |
| Navegación y animaciones | [client/src/QuickNav.jsx](client/src/QuickNav.jsx), [navigation.js](client/src/navigation.js) | [motion.js](client/src/motion.js), [App.css](client/src/App.css), [useSetlistDrag.js](client/src/useSetlistDrag.js) |
| Pantalla completa y reconexión | [client/src/SongSheet.jsx](client/src/SongSheet.jsx) | [live-connection.js](client/src/live-connection.js), [useLiveService.js](client/src/useLiveService.js), [screen-wake-lock.js](client/src/screen-wake-lock.js) |
| Selección rápida en proyección | [client/src/ProjectionSetlist.jsx](client/src/ProjectionSetlist.jsx) | [App.jsx](client/src/App.jsx), [song-search.js](client/src/song-search.js) |
| Chat, mensajes sin leer y avisos | [client/src/GroupChat.jsx](client/src/GroupChat.jsx), [Settings.jsx](client/src/Settings.jsx) | [chat-store.js](server/src/chat-store.js), [chat-push.js](server/src/chat-push.js), [sw.js](client/public/sw.js) |
| App instalable | [client/public/manifest.webmanifest](client/public/manifest.webmanifest) | [client/src/main.jsx](client/src/main.jsx), [client/public/sw.js](client/public/sw.js) |

### Conceptos del proyecto

- **Sincronización.** El coordinador envía órdenes por HTTP. El servidor guarda los cambios en SQLite y envía el estado autorizado a cada dispositivo mediante Server-Sent Events. Los músicos se incorporan automáticamente al servicio. El servidor envía una señal cada 15 segundos para detectar canales que quedan abiertos sin responder. Si el canal se corta, la app reintenta cada 2,5 segundos hasta recuperar el estado. Si el dispositivo pierde la red, se intenta de inmediato al recuperarla. Durante el corte el visor conserva la última canción y avisa que está reconectando. Al volver la conexión, muestra la canción vigente del coordinador y reutiliza las filas si la canción, su revisión, el tono y el capo coinciden.
- **Visor.** El coordinador y los músicos pueden ampliar la canción al área visible. El visor intenta usar la pantalla completa del navegador y mantener la pantalla encendida cuando el dispositivo lo permite. Al cerrar el visor se libera esa solicitud. La letra se muestra en negrita y los acordes en azul, con espaciado monoespaciado para conservar la alineación.
- **Ajustes.** El botón de engranaje aparece solo como ícono a la derecha del estado de conexión. Al abrir Ajustes, gira brevemente si el dispositivo permite animaciones. La barra inferior reúne Inicio, Canciones, Eventos, Chat y Acordes.
- **Biblioteca de acordes.** El coordinador y los músicos pueden abrir **Acordes** desde la barra inferior aunque no haya un servicio en vivo. La biblioteca abre en Piano para quienes sirven como pianistas o tecladistas y en Guitarra para los demás. El selector **Guitarra / Piano** permite cambiar el instrumento durante la consulta. Se elige una nota raíz o se busca un símbolo como `C/E`. Al seleccionar una variante, Guitarra muestra trastes, dedos y cuerdas, con las posiciones de cuerdas al aire primero cuando existen. Las flechas recorren hasta 14 digitaciones por acorde, con formas repartidas a lo largo del mástil hasta el traste 22. Por ejemplo, `D#` incluye la forma de cejilla en el traste 18. Piano marca las teclas y enumera las notas de grave a agudo. Si el símbolo indica un bajo, esa tecla se coloca por debajo del resto y se identifica en la lista. Tocar fuera del diagrama o usar el botón de cerrar vuelve a la misma lista de variantes.
- **Acordes dentro de una canción.** En la vista previa de **Canciones** y en la proyección, toca el símbolo de un acorde para abrir el visor de la biblioteca con las digitaciones de guitarra o el teclado de piano. Se abre con el instrumento que corresponde al servicio musical de la cuenta. Puedes cambiarlo para el acorde que estás consultando. La consulta es personal, funciona en pantalla completa y usa el símbolo que aparece en la partitura. Si una variante todavía carece de diagrama, el visor lo indica.
- **Lista en pantalla completa.** En **Inicio > Banda**, el coordinador puede arrastrar la pestaña del borde derecho hacia el centro, tocarla o activarla con el teclado. El panel muestra el orden del servicio y marca la canción en pantalla. El buscador acepta varios términos del título, cantante o agrupación e ignora las tildes. Al elegir otra canción, el panel se cierra y la proyección continúa en pantalla completa para el coordinador mientras los músicos reciben el cambio habitual.
- **Vista rápida y favoritas.** Los músicos y el coordinador pueden tocar una canción para abrir su vista rápida y marcarla o desmarcarla con el corazón. Solo se anima el ícono si el dispositivo permite animaciones. **Todas** y **Favoritas** muestran sus totales y admiten la misma búsqueda por canción o artista. La canción proyectada lleva la etiqueta **En pantalla** debajo de los controles, alineada al extremo derecho para el coordinador y centrada bajo el corazón para el músico. Las marcas se guardan por cuenta en el navegador del dispositivo. El coordinador puede mantener pulsada una canción, hacer clic derecho o usar `Mayús + F10` para abrir el menú de **Editar** y **Quitar de la lista**. Para salir del menú, toca fuera o usa **Atrás**. Quitar una canción requiere confirmación. Si arrastra desde **Favoritas**, cambia el orden de esas canciones en la lista del servicio y las demás conservan su posición.
- **Edición musical.** El repertorio acepta acordes entre corchetes y hojas importadas con columnas de texto. La transposición conserva las posiciones relativas, la letra y los bajos de acordes invertidos. El visor muestra la raíz y el bajo de los acordes con sostenidos, por ejemplo `A#` y `A#/D` para `Bb` y `Bb/D`, conservando el texto original en el editor. En la edición guardada, el tono indica cómo debe sonar la canción y el capo determina las formas de guitarra. La tonalidad se muestra abreviada, por ejemplo `A` o `Am`.
- **Tono y capo en vivo.** El selector tiene 12 opciones, una por semitono, y muestra los sostenidos como `A#` para el equivalente `Bb`. La etiqueta dorada **Original** identifica el tono guardado. Al proyectar, la canción parte del tono y el capo guardados. Si se cambia el traste antes de elegir un tono en vivo, se conservan las formas y cambia el tono que suena. Elegir un tono en vivo lo fija para los siguientes cambios de traste, aunque se elija el que ya aparece. Desde ese momento, el capo cambia las formas para mantener ese tono. Por ejemplo, una canción en `D` sin capo pasa a sonar en `D#` con forma de `D` al poner el traste 1. Si luego se vuelve a elegir `D`, la forma pasa a `C#`; con traste 2, pasa a `C`. En el selector de capo, **Restablecer** recupera el tono y el traste guardados y libera el tono fijado en vivo. Cambiar de canción también limpia los ajustes en vivo.
- **Tono y capo personales.** Mientras el servicio está activo, el coordinador puede alternar en **Inicio** entre **Banda**, que muestra la proyección del grupo, y **Guitarra**, que abre la misma canción con sus valores originales o con los ajustes personales guardados. **Mi tono** y **Mi capo** están en Guitarra y se recuerdan por cuenta y canción en el dispositivo. **Restablecer**, dentro de **Mi capo**, recupera el traste original y conserva el tono personal. La vista rápida de **Canciones** muestra la partitura guardada.
- **Perfil.** En **Ajustes**, cada persona ve su nombre completo, usuario, roles y función registrada. El lápiz de la foto abre las opciones **Cambiar foto** y **Quitar foto**. **Cerrar sesión** está en la misma tarjeta. Se recorta la foto al centro y se crea un JPEG de hasta 256 × 256 píxeles y 32 KB antes de guardarlo en SQLite. La API usa la cuenta de la sesión para leer el perfil completo y editar su foto.
- **Importación.** El editor recibe un borrador con la letra, los acordes y los datos detectados de la canción. Si Gemini está configurado, compara dos lecturas. El servidor conserva la primera cuando la segunda pierde acordes o desordena una hoja de varias columnas. Cuando Windows devuelve coordenadas, el importador puede usarlas para acercar la posición de los acordes a la letra de la foto. Windows lee DOCX y PDF, y también puede leer imágenes si Gemini no completa la lectura. Guardar la canción y añadirla a la lista son parte de la misma transacción.
- **Ajuste de acordes.** En el editor, abre **Alinear acordes** y arrastra el acorde horizontalmente, sobre su misma fila, hasta la columna donde debe empezar. También puedes seleccionar el acorde y tocar la letra, o desplazarlo con las flechas del teclado. El editor evita que se encimen los acordes y conserva el cambio en el borrador hasta guardarlo. **Tono** y **Capo** abren una cuadrícula que se cierra al elegir una opción, tocar fuera o usar el control de cierre del dispositivo cuando está disponible.
- **Eventos.** El calendario es visible para todo el grupo, incluidas las cuentas nuevas. Al crear, editar o eliminar un evento, el servidor emite un aviso por el canal en vivo y la pantalla de Eventos se actualiza aunque el músico permanezca en ella. El servidor también envía el aviso al reconectar para recuperar cambios hechos durante el corte. El evento próximo ocupa todo el ancho y se distingue por su degradado, su sombra y su fecha en negrita. Las tarjetas entran con una transición breve cuando el dispositivo permite animaciones. El coordinador crea eventos con el botón **+** a la derecha del título **Eventos**, incluso cuando no hay eventos próximos. Puede editar con el lápiz y elegir los recordatorios para el calendario del teléfono. El archivo de Apple contiene los avisos elegidos y en Google Calendar se confirman al guardar. El servicio se inicia desde Inicio y usa la lista general de Canciones.
- **Portadas.** El navegador reconoce JPEG, PNG, WebP, HEIC, HEIF y AVIF por los bytes del archivo. Antes de subirla, reduce la foto a un máximo de 1280 × 800 píxeles y 128 KiB en WebP o JPEG. El decodificador [heic-to](https://github.com/hoppergee/heic-to) se carga cuando el navegador necesita ayuda para abrir un archivo HEIF o AVIF. El calendario solo incluye la portada del próximo evento si pesa hasta 32 KiB. Si supera ese tamaño, se descarga aparte con prioridad alta. Las demás se descargan al acercarse a la zona visible. Al reemplazar una portada, la revisión del evento actualiza la URL de la imagen.

- **Chat del equipo.** SQLite conserva la conversación y el canal en vivo avisa cuando llegan mensajes. Las burbujas nuevas entran suavemente desde su lado del chat con un rebote leve si el dispositivo permite animaciones. Cada mensaje muestra la foto actual del remitente o su inicial. Las miniaturas se descargan por separado y requieren acceso al chat. Los avisos excluyen al autor. Al enviar, se comprueba la suscripción del navegador para retirar una asociación anterior cuando se usa otra cuenta en el mismo dispositivo. El menú indica cuántos mensajes hay sin leer y al abrir el chat se marca dónde empieza esa lectura. Las cuentas nuevas ven los mensajes publicados desde su registro, incluida su bienvenida. El menú de tres rayas doradas se despliega junto al botón con una animación elástica breve que respeta **Reducir movimiento**. Allí está **Vaciar chat**. Al confirmar, el historial anterior se oculta para esa cuenta. Mantén presionado un mensaje o abre sus opciones con clic derecho o con el teclado. En mensajes propios puedes **Editar**, **Eliminar para todos** o **Eliminar para mí**. En mensajes de otras personas puedes **Eliminar para mí**. Las ediciones se marcan como **Editado** en el chat. El borrado personal se guarda en la cuenta y solo afecta sus dispositivos.
- **Arranque y navegación.** La pantalla de arranque se muestra durante al menos dos segundos mientras se verifica la sesión. Para una sesión válida en la app instalada, la solicitud de notificaciones empieza en esa misma pantalla cuando el permiso está pendiente. El tiempo de carga y la respuesta del sistema se esperan por separado. Si la solicitud automática termina sin decisión o falla, aparece el botón para reintentar. El tema elegido se guarda en el dispositivo. El tema oscuro usa gris carbón con acentos azul apagado. El tema claro usa un fondo gris azulado y tarjetas más claras. Los botones principales y las etiquetas de estado activo tienen fondo carbón. Los campos y las etiquetas de tono se distinguen dentro de sus tarjetas. El logo adapta sus rayas y su texto al tema. Los diálogos, el reordenamiento y las entradas del chat respetan la configuración **Reducir movimiento**.
- **Roles y sesiones.** SQLite conserva el servicio musical, el rol del equipo y el permiso de administrador en campos separados. Los servicios musicales escritos antes del selector se conservan al actualizar. El servidor agrega los campos necesarios al abrir una base anterior y reconoce a la cuenta `cristian` como administrador principal. Las operaciones de miembros verifican los permisos en el servidor. Los cambios de rol o servicio musical se comunican por el canal en vivo. Al eliminar una cuenta, el servidor retira su acceso, credenciales y suscripciones. Conserva el identificador necesario para que el historial de chat siga funcionando.

## Verificar cambios

```powershell
npm --prefix server test
npm --prefix client run lint
npm --prefix client run build
```

Las pruebas del servidor usan bases aisladas. Cubren cuentas, permisos, servicio en vivo, repertorio, transposición, importación, calendario y chat. También comprueban la reutilización del visor y simulan la recepción de notificaciones web.

Antes de publicar, usa una cuenta de prueba para registrar, instalar y abrir Ministros desde su icono en un teléfono. Comprueba la bienvenida, el permiso de notificaciones y el ingreso para ambas respuestas del aviso. Desde una cuenta administradora, confirma que cancelar la eliminación conserva al miembro y que cambiar el rol actualiza sus permisos. Prueba una importación y el ajuste de un acorde antes de guardarla.

Para comprobar la proyección, parte de una canción guardada en `D` sin capo. Sube al traste 1 y verifica `D#` con forma de `D`. Elige `D` y verifica la forma `C#`. Pasa al traste 2 y verifica la forma `C`. Pulsa **Restablecer** para recuperar `D` y el traste 0. En el teléfono, comprueba que tocar fuera de la vista rápida la cierre igual que **Atrás**.

En la proyección de **Banda**, abre la pantalla completa y arrastra la pestaña derecha hacia el centro. Busca otra canción por nombre o agrupación y selecciónala. Comprueba que el panel se cierre, el visor siga a pantalla completa y la cuenta de músico reciba la nueva canción. Repite con un toque o clic en la pestaña y en un navegador que use el visor ampliado.

Para verificar Eventos, deja la pantalla abierta con una cuenta de músico. Desde la cuenta coordinadora crea un evento, cambia el nombre y la portada, y luego elimínalo. Comprueba que el músico reciba cada cambio en la misma pantalla. Corta su conexión durante una edición y restablécela para verificar que recupere el calendario actualizado.

Para verificar la recuperación, deja una canción proyectada en pantalla completa y detén el servidor. Comprueba que el músico conserve la partitura y vea el aviso de reconexión. Levanta el servidor, comprueba que el estado vuelva a **Conectado** y proyecta otra canción desde la cuenta coordinadora.

En Git se incluyen los archivos fuente, los recursos públicos y ambos `package-lock.json`. `.gitignore` excluye `server/.env`, las bases de datos, `node_modules` y `client/dist`. La compilación vuelve a generar `client/dist` en el equipo donde se ejecuta el proyecto.
