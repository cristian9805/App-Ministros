import { sessionSeconds } from './auth-store.js';

const cookieName = 'ministros_session';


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

export function sessionCookie(token, secure) {
  // Max-Age=0 elimina la cookie. En el despliegue HTTPS, Secure la limita a conexiones cifradas.
  const maxAge = token ? sessionSeconds : 0;
  return `${cookieName}=${token ?? ''}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
}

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
