// Identifica a este dispositivo mientras la app está abierta. Sirve para reconocer los saltos de popurrí que él mismo envió.
// getRandomValues también funciona al probar desde la red local, sin HTTPS.
export const deviceId = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('')
