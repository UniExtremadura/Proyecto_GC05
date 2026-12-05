import { useEffect, useRef, useState } from 'react';
import { getProfile } from './api/profile.js';
import { getHistorialSolicitud, getSolicitudesHistorial, TAMANO_PAGINA } from './api/historial.js';

const ACCIONES = { CREACION: 'Solicitud creada', CONSULTA: 'Consulta', DECISION: 'Decisión', ENTREGA: 'Entrega del objeto' };
const ROLES = { USUARIO: 'Usuario', CONSERJE: 'Conserje', ADMINISTRADOR: 'Administrador' };
const ENTIDADES = { SOLICITUD: 'Solicitud', HALLAZGO: 'Hallazgo' };

const fecha = value => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value ?? '') : date.toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' });
};

/** El correo de otros actores llega como null (solo se ve el propio, salvo el Administrador). */
const actor = ({ rol, correo } = {}) => `${ROLES[rol] ?? 'Cuenta'}${correo ? ` · ${correo}` : ''}`;

function cambio({ accion, estadoAnterior, estadoNuevo }) {
  if (accion === 'CONSULTA') return `Estado en ese momento: ${estadoNuevo}`;
  return estadoAnterior ? `${estadoAnterior} → ${estadoNuevo}` : `Estado inicial: ${estadoNuevo}`;
}

/** SCRUM-77 / US-021 · Historial de recuperación.
 * Una sola pantalla para Usuario, Conserje y Administrador: el servidor limita qué solicitudes
 * ve cada uno (US-021-AC-02, AC-03, AC-04 y AC-07). Es solo de lectura (AC-06).
 */
export function HistorialPage({ onAccountChange }) {
  const [rol, setRol] = useState(null);
  const [lista, setLista] = useState({ status: 'loading', items: [], more: false });
  const [detalle, setDetalle] = useState(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    start();
    return () => { alive.current = false; };
  }, []);

  function fail(error, set) {
    if (error.status === 401) onAccountChange?.(null);
    set(error);
  }

  async function start() {
    try {
      const account = await getProfile();
      if (!alive.current) return;
      setRol(account.rol);
      await loadPage(0, []);
    } catch (error) {
      if (alive.current) fail(error, e => setLista({ status: 'error', items: [], more: false, error: e }));
    }
  }

  async function loadPage(offset, previous) {
    setLista(current => ({ ...current, status: previous.length ? 'more' : 'loading' }));
    try {
      const { solicitudes } = await getSolicitudesHistorial(offset);
      if (!alive.current) return;
      setLista({ status: 'ready', items: [...previous, ...solicitudes], more: solicitudes.length === TAMANO_PAGINA });
    } catch (error) {
      if (alive.current) fail(error, e => setLista({ status: previous.length ? 'ready' : 'error', items: previous, more: true, error: e }));
    }
  }

  async function open(solicitud) {
    setDetalle({ solicitud, status: 'loading' });
    try {
      const { historial } = await getHistorialSolicitud(rol, solicitud.id);
      if (alive.current) setDetalle({ solicitud, status: 'ready', historial });
    } catch (error) {
      if (alive.current) fail(error, e => setDetalle({ solicitud, status: 'error', error: e }));
    }
  }

  const errorBox = error => <div role="alert" className="error">
    <p>{error.message}</p>
    {error.status === 401 && <a href="#inicio-sesion">Iniciar sesión</a>}
  </div>;

  function renderLista() {
    if (lista.status === 'loading') return <p role="status">Cargando el historial…</p>;
    if (lista.status === 'error') return errorBox(lista.error);
    if (!lista.items.length) return <p className="cuenta-empty">No hay solicitudes de recuperación en tu historial.</p>;
    return <>
      <ul className="cuenta-list" aria-label="Solicitudes de recuperación">
        {lista.items.map(item => <li key={item.id} className="cuenta-item">
          <div className="cuenta-info">
            <h3>{item.hallazgoDescripcion}</h3>
            <p className="help">{[item.facultad, `Creada el ${fecha(item.creadaEn)}`].filter(Boolean).join(' · ')}</p>
            <div className="cuenta-badges">
              <span className={`estado estado-${String(item.estado).toLowerCase()}`}>Solicitud {item.estado}</span>
              <span className="cuenta-role">Hallazgo {item.hallazgoEstado}</span>
            </div>
          </div>
          <div className="cuenta-item-actions">
            <button type="button" className="secondary" onClick={() => open(item)}
              aria-label={`Ver historial de la solicitud de ${item.hallazgoDescripcion}`}>Ver historial</button>
          </div>
        </li>)}
      </ul>
      {lista.error && errorBox(lista.error)}
      {lista.more && <button type="button" className="secondary" disabled={lista.status === 'more'}
        onClick={() => loadPage(lista.items.length, lista.items)}>{lista.status === 'more' ? 'Cargando…' : 'Ver más solicitudes'}</button>}
    </>;
  }

  function renderDetalle() {
    const { solicitud } = detalle;
    return <>
      <p><button type="button" className="secondary" onClick={() => setDetalle(null)}>← Volver al listado</button></p>
      <h2>{solicitud.hallazgoDescripcion}</h2>
      <p className="help">Solicitud {solicitud.estado} · Hallazgo {solicitud.hallazgoEstado}</p>
      {detalle.status === 'loading' && <p role="status">Cargando los movimientos…</p>}
      {detalle.status === 'error' && errorBox(detalle.error)}
      {detalle.status === 'ready' && (detalle.historial.length
        ? <ol className="historial-list" aria-label="Movimientos de la solicitud">
          {detalle.historial.map(evento => <li key={evento.id} className="historial-item">
            <p><strong>{ACCIONES[evento.accion] ?? evento.accion}</strong>
              {' · '}<time dateTime={evento.fecha}>{fecha(evento.fecha)}</time></p>
            <p>{ENTIDADES[evento.entidad] ?? evento.entidad}: {cambio(evento)}</p>
            <p className="help">Por: {actor(evento.actor)}</p>
            {evento.motivo && <p className="help">{evento.motivo}</p>}
          </li>)}
        </ol>
        : <p className="cuenta-empty">Esta solicitud todavía no tiene movimientos registrados.</p>)}
    </>;
  }

  return <main className="admin-cuentas">
    <header className="home-header">
      <a className="brand" href="#app">Lost&Found UEx</a>
      <a href="#app">Volver al inicio</a>
    </header>
    <section className="card" aria-labelledby="historial-title">
      <h1 id="historial-title">Historial de recuperación</h1>
      <p className="help">Aquí se ven los pasos de cada solicitud: cuándo se creó, quién la consultó, la decisión y la entrega. Es solo para consultar: no se puede cambiar nada.</p>
      {detalle ? renderDetalle() : renderLista()}
    </section>
  </main>;
}
