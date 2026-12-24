const windowMs = 60_000;

// Limita los intentos fallidos de cada usuario sin bloquear el ingreso del resto del equipo.
export function createLoginLimiter({ perDevice = 10, perUser = 100, concurrent = 2, waiting = 50 } = {}) {
  const failures = new Map();
  const queue = [];
  let windowStart = 0;
  let running = 0;

  const deviceKey = (username, address) => JSON.stringify([username, address]);

  // Los intentos se cuentan por minuto y se olvidan al empezar el siguiente.
  function blocked(username, address) {
    const now = Date.now();
    if (now - windowStart >= windowMs) {
      windowStart = now;
      failures.clear();
    }
    return (failures.get(deviceKey(username, address)) ?? 0) >= perDevice || (failures.get(username) ?? 0) >= perUser;
  }

  function fail(username, address) {
    for (const key of [deviceKey(username, address), username]) failures.set(key, (failures.get(key) ?? 0) + 1);
  }

  // Verificar una contraseña consume memoria. Los ingresos simultáneos esperan su turno.
  async function acquire() {
    if (running < concurrent) {
      running++;
      return true;
    }
    if (queue.length >= waiting) return false;
    await new Promise((resolve) => queue.push(resolve));
    return true;
  }

  function release() {
    const next = queue.shift();
    if (next) next();
    else running--;
  }

  return { blocked, fail, acquire, release };
}
