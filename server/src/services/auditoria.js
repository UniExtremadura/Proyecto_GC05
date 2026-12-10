import validator from 'validator';

export class AuditoriaError extends Error {
  constructor(status, message, errors) {
    super(message);
    this.status = status;
    this.errors = errors;
  }
}

export const OPERACIONES_AUDITORIA = new Set([
  'CREACION', 'EDICION', 'ACTIVACION', 'DESACTIVACION', 'CAMBIO_ROL', 'ASIGNACION', 'REVOCACION',
]);
export const ELEMENTOS_AUDITORIA = new Set([
  'CUENTA', 'FACULTAD', 'CENTRO', 'CATEGORIA', 'ASIGNACION_CONSERJE',
]);

const PARAMETROS = new Set(['pagina', 'limite', 'actor', 'operacion', 'elemento', 'desde', 'hasta']);
const LIMITE_MAX = 100;
const PAGINA_MAX = 100000;

function fechaValida(valor) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(valor)) return false;
  const fecha = new Date(`${valor}T00:00:00Z`);
  return Number.isFinite(fecha.getTime()) && fecha.toISOString().slice(0, 10) === valor;
}

function entero(valor, minimo, maximo) {
  if (!/^\d{1,6}$/.test(valor)) return null;
  const numero = Number(valor);
  return numero >= minimo && numero <= maximo ? numero : null;
}

/** SCRUM-154 / US-026-AC-03: valida los filtros antes de consultar. */
function leerFiltros(query) {
  const errors = {};
  const valores = {};

  for (const [clave, valor] of Object.entries(query ?? {})) {
    if (!PARAMETROS.has(clave)) {
      errors[clave] = 'Parámetro no admitido.';
    } else if (typeof valor !== 'string') {
      errors[clave] = 'Indica un único valor.';
    } else {
      valores[clave] = valor.trim();
    }
  }

  const pagina = valores.pagina ? entero(valores.pagina, 1, PAGINA_MAX) : 1;
  if (pagina === null) errors.pagina = 'La página debe ser un número entero positivo.';

  const limite = valores.limite ? entero(valores.limite, 1, LIMITE_MAX) : 20;
  if (limite === null) errors.limite = `El límite debe estar entre 1 y ${LIMITE_MAX}.`;

  const actor = valores.actor || null;
  if (actor && ([...actor].length > 254 || actor.includes('\0'))) {
    errors.actor = 'El actor no puede superar los 254 caracteres.';
  }

  const operacion = valores.operacion || null;
  if (operacion && !OPERACIONES_AUDITORIA.has(operacion)) errors.operacion = 'Operación no válida.';

  const elemento = valores.elemento || null;
  if (elemento && !ELEMENTOS_AUDITORIA.has(elemento)) errors.elemento = 'Tipo de elemento no válido.';

  const desde = valores.desde || null;
  const hasta = valores.hasta || null;
  if (desde && !fechaValida(desde)) errors.desde = 'Introduce una fecha válida (AAAA-MM-DD).';
  if (hasta && !fechaValida(hasta)) errors.hasta = 'Introduce una fecha válida (AAAA-MM-DD).';
  if (!errors.desde && !errors.hasta && desde && hasta && desde > hasta) {
    errors.hasta = 'La fecha final no puede ser anterior a la inicial.';
  }

  if (Object.keys(errors).length) {
    throw new AuditoriaError(400, 'Revisa los filtros de auditoría.', errors);
  }

  // El actor se busca por identificador exacto o por parte del correo.
  const esId = actor !== null && validator.isUUID(actor);
  return {
    pagina,
    limite,
    filtros: {
      actorId: esId ? actor.toLowerCase() : null,
      actorEmail: actor !== null && !esId ? actor.toLowerCase() : null,
      operacion,
      elemento,
      desde,
      hasta,
      limite,
      offset: (pagina - 1) * limite,
    },
  };
}

export function createAuditoriaService(storage) {
  return {
    // US-026-AC-04/AC-05: consulta de solo lectura, exclusiva de Administradores.
    async list(user, query) {
      if (user?.rol !== 'ADMINISTRADOR') {
        throw new AuditoriaError(403, 'Solo los administradores pueden consultar la auditoría.');
      }
      const { pagina, limite, filtros } = leerFiltros(query);
      if (typeof storage?.list !== 'function') {
        throw new AuditoriaError(503, 'La consulta de auditoría no está disponible.');
      }
      const { registros, total } = await storage.list(filtros);
      return { registros, total, pagina, limite };
    },
  };
}
