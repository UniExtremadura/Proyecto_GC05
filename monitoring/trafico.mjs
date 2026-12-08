// Práctica 5: genera tráfico contra Lost&Found UEx para el Dashboard de Grafana Cloud.
// Uso: npm run start:otel (en otra terminal) y después npm run trafico.
// Variables opcionales: TRAFICO_URL (por defecto http://localhost:3000) y TRAFICO_MINUTOS (por defecto 10).
// Solo usa una cuenta ficticia (R-03). No ejecutar contra un despliegue real.

const BASE = (process.env.TRAFICO_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const MINUTOS = Number(process.env.TRAFICO_MINUTOS ?? 10);
const CUENTA = {
  email: 'trafico.grafana@example.com',
  password: 'Trafico1234',
  nombre: 'Tráfico',
  apellidos: 'Grafana Ficticio',
};

const estados = new Map();
let cookie = '';

async function peticion(method, path, { body, conSesion = true } = {}) {
  const headers = { Origin: BASE };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (conSesion && cookie) headers.Cookie = cookie;
  try {
    const res = await fetch(`${BASE}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie && conSesion) cookie = setCookie.split(';')[0];
    await res.arrayBuffer();
    estados.set(res.status, (estados.get(res.status) ?? 0) + 1);
    return res.status;
  } catch {
    estados.set('sin respuesta', (estados.get('sin respuesta') ?? 0) + 1);
    return 0;
  }
}

async function iniciarSesion() {
  // Si la cuenta ya existe, el registro falla y simplemente se inicia sesión.
  await peticion('POST', '/api/auth/register', { body: CUENTA, conSesion: false });
  const status = await peticion('POST', '/api/auth/login', {
    body: { email: CUENTA.email, password: CUENTA.password },
  });
  if (status !== 200) {
    console.error(`No se pudo iniciar sesión (HTTP ${status}). ¿Está arrancada la aplicación en ${BASE}?`);
    process.exit(1);
  }
}

// Peticiones normales de un usuario autenticado, con su peso relativo.
const navegacion = [
  [4, () => peticion('GET', '/api/hallazgos')],
  [3, () => peticion('GET', '/api/avisos')],
  [2, () => peticion('GET', '/api/hallazgos/opciones')],
  [2, () => peticion('GET', '/api/avisos/opciones')],
  [2, () => peticion('GET', '/api/profile/me')],
  [2, () => peticion('GET', '/api/solicitudes/mias')],
  [1, () => peticion('GET', '/api/hallazgos/mios')],
  [1, () => peticion('GET', '/api/avisos/mios')],
  [1, () => peticion('GET', '/', { conSesion: false })],
  // Errores esperados, para la tasa de errores y el gráfico por código de estado.
  [1, () => peticion('GET', '/api/profile/me', { conSesion: false })], // 401
  [1, () => peticion('GET', `/api/hallazgos/${crypto.randomUUID()}`)], // 404
  [1, () => peticion('GET', `/api/solicitudes/${crypto.randomUUID()}`)], // 404
];
const total = navegacion.reduce((suma, [peso]) => suma + peso, 0);

function elegir() {
  let r = Math.random() * total;
  for (const [peso, accion] of navegacion) {
    if ((r -= peso) < 0) return accion;
  }
  return navegacion[0][1];
}

const esperar = ms => new Promise(resolve => setTimeout(resolve, ms));

function resumen() {
  const texto = [...estados].sort().map(([estado, n]) => `${estado}: ${n}`).join(' · ');
  console.log(`[${new Date().toLocaleTimeString()}] ${texto}`);
}

await iniciarSesion();
console.log(`Generando tráfico contra ${BASE} durante ${MINUTOS} min (Ctrl+C para parar).`);

const fin = Date.now() + MINUTOS * 60_000;
const informe = setInterval(resumen, 30_000);
let ultimoErrorLento = 0;

while (Date.now() < fin) {
  await elegir()();

  // Cada minuto, un inicio de sesión fallido (401) y un aviso inválido (400).
  // Se espacian para no agotar los límites de intentos de la aplicación.
  if (Date.now() - ultimoErrorLento > 60_000) {
    ultimoErrorLento = Date.now();
    await peticion('POST', '/api/auth/login', {
      body: { email: CUENTA.email, password: 'Incorrecta1' },
      conSesion: false,
    });
    await peticion('POST', '/api/avisos', { body: { descripcion: '' } });
  }

  await esperar(150 + Math.random() * 450);
}

clearInterval(informe);
resumen();
console.log('Tráfico terminado.');
