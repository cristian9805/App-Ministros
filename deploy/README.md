# Piloto por Internet

La configuración está preparada para Ubuntu, Node.js 24, Nginx y systemd. Nginx sirve React y pasa las solicitudes de la API al puerto 3001 de la interfaz local. La aplicación usa una base SQLite independiente del piloto de Windows.

La importación de archivos requiere el servidor de Windows.

## Preparación del servidor

1. Con el alojamiento aprobado, define un subdominio para la prueba y obtén un certificado TLS válido para ese nombre. En `nginx/ministros.conf`, cambia `ministros.example.invalid` por el subdominio real y ajusta las rutas del certificado si corresponde.
2. Instala Node.js 24 en el servidor. Si el binario tiene una ruta distinta de `/usr/bin/node`, ajusta la unidad systemd y el comando de alta de cuentas.
3. Copia el proyecto limpio a `/opt/ministros`. Excluye `node_modules`, `server/data` y `server/.env`. Ejecuta `npm ci --omit=dev` desde `/opt/ministros/server`. Compila React desde `/opt/ministros/client` con `npm ci` y `npm run build`. Comprueba que Nginx pueda leer `client/dist`.
4. Crea el usuario y grupo de sistema `ministros`. Instala la unidad `systemd/ministros.service`, ejecuta `sudo systemctl daemon-reload` y arranca el servicio. Comprueba `curl -fsS http://127.0.0.1:3001/api/health`. El resultado esperado es `{"ok":true}`.
5. Da de alta las cuentas antes de habilitar el sitio de Nginx. Ejecuta en una consola privada y guarda las claves generadas.

   ```sh
   sudo -u ministros env NODE_ENV=production MINISTROS_DATABASE=/var/lib/ministros/ministros.sqlite \
     /usr/bin/node /opt/ministros/server/scripts/create-accounts.js
   ```

6. Instala la configuración de Nginx una vez que el certificado esté disponible. Comprueba `sudo nginx -t` antes de recargar Nginx. Verifica `/api/health` desde la URL HTTPS y habilita el arranque automático del servicio con `sudo systemctl enable ministros`.

## Prueba de aceptación

1. Inicia sesión como coordinador en la PC y como músico en un teléfono con el Wi‑Fi apagado y los datos móviles activos. Anota el navegador y las dos redes usadas.
2. Inicia el servicio desde la PC. Verifica que el teléfono se incorpore automáticamente y que el panel del coordinador registre el ingreso.
3. Cambia varias veces de canción y anota cuánto tarda en actualizarse la letra en el teléfono. Para una estimación más precisa, graba ambas pantallas en un mismo video y revisa el tiempo entre la selección y el cambio en pantalla.
4. Abre la canción a pantalla completa en el teléfono. Comprueba que la letra en negrita y los acordes azules conserven su alineación y que la pantalla permanezca encendida si el navegador admite esa función.
5. Desconecta temporalmente el teléfono. El visor debe conservar la canción y mostrar «Sin conexión. Reconectando…». Cambia de canción en la PC y reconecta el teléfono. Comprueba que vuelva a la canción activa y que su asistencia siga registrada una sola vez.
6. Finaliza el servicio y comprueba que el teléfono vuelva a la pantalla de espera.
7. Con una cuenta nueva de prueba, comprueba que el calendario muestre eventos previos y próximos del grupo. En el chat, comprueba que la cuenta reciba los mensajes enviados desde su registro.
