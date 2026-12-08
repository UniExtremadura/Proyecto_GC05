// Práctica 5 · Arranque de OpenTelemetry para el monolito (ESM).
//
// 1. Registra el hook de import-in-the-middle. Sin él, los módulos que el
//    proyecto carga con `import` (express, pg) no se instrumentan y las
//    métricas HTTP llegan sin la etiqueta http_route.
// 2. Arranca la instrumentación automática (lee las variables OTEL_* de .env).
// 3. Emite un log OTLP por cada petición atendida (método, ruta, estado y
//    duración) para el panel de Logs. Se engancha al canal de diagnóstico de
//    node:http, así que no hay que tocar el código de la aplicación.
import { register } from 'node:module';
import { subscribe } from 'node:diagnostics_channel';

register('@opentelemetry/instrumentation/hook.mjs', import.meta.url);
await import('@opentelemetry/auto-instrumentations-node/register');

const { logs, SeverityNumber } = await import('@opentelemetry/api');
const logger = logs.getLogger('lostfound-gc05-http');
const inicio = new WeakMap();

subscribe('http.server.request.start', ({ request }) => {
  inicio.set(request, process.hrtime.bigint());
});

subscribe('http.server.response.finish', ({ request, response }) => {
  const ruta = (request.url ?? '/').split('?')[0];
  if (!ruta.startsWith('/api/')) return;

  const comienzo = inicio.get(request);
  const ms = comienzo ? Number(process.hrtime.bigint() - comienzo) / 1e6 : undefined;
  const estado = response.statusCode;
  const nivel = estado >= 500 ? ['ERROR', SeverityNumber.ERROR]
    : estado >= 400 ? ['WARN', SeverityNumber.WARN]
      : ['INFO', SeverityNumber.INFO];

  logger.emit({
    severityText: nivel[0],
    severityNumber: nivel[1],
    body: `${request.method} ${ruta} ${estado}${ms === undefined ? '' : ` ${ms.toFixed(1)} ms`}`,
    attributes: {
      'http.request.method': request.method,
      'url.path': ruta,
      'http.response.status_code': estado,
      ...(ms === undefined ? {} : { 'http.server.duration_ms': Math.round(ms * 10) / 10 }),
    },
  });
});
