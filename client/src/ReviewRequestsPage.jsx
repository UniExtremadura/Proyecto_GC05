import { useEffect, useState } from 'react';
import { getSolicitudRevision, getSolicitudesRevision, registrarDecision } from './api/solicitudes.js';

const MAX_TEXTO = 2000;

export function ReviewRequestsPage() {
  const [solicitudes, setSolicitudes] = useState([]);
  const [solicitud, setSolicitud] = useState(null);
  const [accion, setAccion] = useState('');
  const [texto, setTexto] = useState('');
  const [ocupado, setOcupado] = useState(true);
  const [error, setError] = useState(null);
  const [mensaje, setMensaje] = useState('');
  const [recarga, setRecarga] = useState(0);

  useEffect(() => {
    let vigente = true;
    getSolicitudesRevision('Pendiente')
      .then(data => { if (vigente) setSolicitudes(data.solicitudes); })
      .catch(fallo => { if (vigente) setError(fallo); })
      .finally(() => { if (vigente) setOcupado(false); });
    return () => { vigente = false; };
  }, [recarga]);

  function actualizar() {
    setSolicitud(null);
    setSolicitudes([]);
    setAccion('');
    setTexto('');
    setError(null);
    setOcupado(true);
    setRecarga(valor => valor + 1);
  }

  function gestionarError(fallo) {
    setError(fallo);
    if ([401, 403].includes(fallo.status)) {
      setSolicitud(null);
      setSolicitudes([]);
    }
  }

  async function verDetalle(id) {
    setOcupado(true);
    setSolicitud(null);
    setAccion('');
    setTexto('');
    setMensaje('');
    setError(null);
    try {
      setSolicitud((await getSolicitudRevision(id)).solicitud);
    } catch (fallo) {
      gestionarError(fallo);
    } finally {
      setOcupado(false);
    }
  }

  const validacion = accion === 'validacion';
  const etiqueta = validacion ? 'Instrucciones de recogida' : 'Motivo del rechazo';
  const revisarEstado = error && [0, 404, 409, 500, 503].includes(error.status);

  async function confirmar(event) {
    event.preventDefault();
    const detalle = texto.trim();
    if (!accion || !detalle || detalle.length > MAX_TEXTO || ocupado || revisarEstado) return;
    setOcupado(true);
    setError(null);
    try {
      await registrarDecision(solicitud.id, accion, validacion
        ? { instruccionesRecogida: detalle }
        : { motivo: detalle });
      setMensaje(validacion ? 'Solicitud validada.' : 'Solicitud rechazada.');
      actualizar();
    } catch (fallo) {
      gestionarError(fallo);
      setOcupado(false);
    }
  }

  return (
    <main className="my-findings-page">
      <a href="#app">Volver a la portada</a>
      <h1>Revisar solicitudes de recuperación</h1>
      <section className="card" aria-labelledby="pendientes-title">
        <h2 id="pendientes-title">Solicitudes pendientes de tu facultad</h2>
        <button type="button" disabled={ocupado} onClick={actualizar}>Actualizar listado</button>
        {ocupado && <p role="status">Cargando…</p>}
        {mensaje && <p role="status">{mensaje}</p>}
        {error && <p role="alert">{error.message}</p>}
        {error?.status === 401 && <a href="#inicio-sesion">Iniciar sesión</a>}
        {!ocupado && !error && !solicitudes.length && <p>No hay solicitudes pendientes.</p>}
        {solicitudes.length > 0 && (
          <ul>
            {solicitudes.map(item => (
              <li key={item.id}>
                <strong>{item.hallazgoDescripcion}</strong>{' · '}
                {item.solicitanteNombre} {item.solicitanteApellidos}{' '}
                <button type="button" disabled={ocupado} onClick={() => verDetalle(item.id)}>
                  Ver detalle
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      {solicitud && (
        <section className="card" aria-labelledby="revision-detalle-title">
          <h2 id="revision-detalle-title">{solicitud.hallazgoDescripcion}</h2>
          <dl>
            <dt>Estado</dt><dd>{solicitud.estado}</dd>
            <dt>Facultad</dt><dd>{solicitud.facultad}</dd>
            <dt>Solicitante</dt><dd>{solicitud.solicitanteNombre} {solicitud.solicitanteApellidos}</dd>
            <dt>Justificación de propiedad</dt><dd>{solicitud.justificacion}</dd>
            <dt>Rasgos privados del hallazgo</dt><dd>{solicitud.rasgosPrivados || 'Sin rasgos registrados'}</dd>
          </dl>
          {solicitud.estado === 'Pendiente' && (
            <fieldset disabled={ocupado || !!revisarEstado}>
              <legend>Decisión</legend>
              <button type="button" aria-pressed={validacion} onClick={() => { setAccion('validacion'); setTexto(''); }}>
                Validar
              </button>{' '}
              <button type="button" aria-pressed={accion === 'rechazo'} onClick={() => { setAccion('rechazo'); setTexto(''); }}>
                Rechazar
              </button>
              {accion && (
                <form onSubmit={confirmar}>
                  <label htmlFor="revision-texto">{etiqueta}</label>
                  <textarea id="revision-texto" required maxLength={MAX_TEXTO} value={texto}
                    onChange={event => setTexto(event.target.value)} />
                  <button type="submit" disabled={!texto.trim()}>
                    {validacion ? 'Confirmar validación' : 'Confirmar rechazo'}
                  </button>
                </form>
              )}
            </fieldset>
          )}
        </section>
      )}
    </main>
  );
}
