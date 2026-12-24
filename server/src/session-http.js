// Cookie de sesión, dirección del cliente y comprobación del origen de las solicitudes.

const cookieName = 'ministros_session';
// El servidor decide cuándo vence la sesión. La cookie dura más para no cortarla mientras se usa.
const cookieSeconds = 30 * 24 * 60 * 60;

function cookieValue(request, name) {
  return (request.headers.cookie ?? '').split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}

export function readSessionToken(request) {
  const value = cookieValue(request, cookieName);
  return /^[a-f0-9]{64}$/.test(value ?? '') ? value : undefined;
}

// Nginx y Tailscale informan la dirección del dispositivo. El último valor es el que agrega el proxy local.
export function clientAddress(request) {
  const forwarded = request.headers['x-forwarded-for']?.split(',').at(-1).trim();
  return forwarded || request.socket.remoteAddress || '';
}

export function sessionCookie(token, secure) {
  // Max-Age=0 elimina la cookie. En el despliegue HTTPS, Secure la limita a conexiones cifradas.
  const maxAge = token ? cookieSeconds : 0;
  return `${cookieName}=${token ?? ''}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
}

// Evita que otra página envíe cambios con la sesión de la persona.
export function isSameOrigin(request, secure = false, publicOrigin) {
  const origin = request.headers.origin;
  if (!origin) return true;
  try {
    const url = new URL(origin);
    // En el piloto se comprueba el origen público aunque el proxy cambie el encabezado Host.
    if (publicOrigin) return url.origin === publicOrigin;
    const allowedProtocols = secure ? ['https:'] : ['http:', 'https:'];
    return allowedProtocols.includes(url.protocol) && url.host === request.headers.host;
  } catch {
    return false;
  }
}
