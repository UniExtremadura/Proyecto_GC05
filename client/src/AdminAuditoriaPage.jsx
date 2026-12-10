import { useEffect, useRef, useState } from 'react';
import { getProfile } from './api/profile.js';
import { AUDIT_ELEMENTS, AUDIT_FIELDS, AUDIT_OPERATIONS, listAuditoria, validateAuditFilters } from './api/auditoria.js';

const EMPTY_FILTERS = { actor: '', operacion: '', elemento: '', desde: '', hasta: '' };
const emptyList = () => ({ registros: [], total: 0, pagina: 1, limite: 20 });
const stateText = value => value === null ? 'Sin valor' : typeof value === 'boolean' ? value ? 'Sí' : 'No' : String(value);
function AuditState({ title, state }) {
  return <section><h4>{title}</h4>{state && Object.keys(state).length ?
    <dl>{Object.entries(state).map(([field, value]) => <div key={field}><dt>{AUDIT_FIELDS[field]}</dt><dd>{stateText(value)}</dd></div>)}</dl> :
    <p className="help">No consta un estado {title === 'Antes' ? 'anterior' : 'posterior'} aplicable.</p>}</section>;
}

/** SCRUM-153: consulta únicamente. Raúl implementa el registro y la autorización
 * real en SCRUM-154. El contrato propuesto está aislado en api/auditoria.js.
 */
export function AdminAuditoriaPage({ onAccountChange }) {
  const [draft, setDraft] = useState(EMPTY_FILTERS);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [list, setList] = useState(emptyList);
  const [status, setStatus] = useState('loading');
  const [authorized, setAuthorized] = useState(false);
  const [error, setError] = useState('');
  const alive = useRef(false);
  const request = useRef(null);
  const sequence = useRef(0);
  const feedback = useRef(null);

  useEffect(() => {
    alive.current = true;
    initialize();
    return () => { alive.current = false; sequence.current += 1; request.current?.abort(); };
  }, []);
  useEffect(() => { if (error) feedback.current?.focus(); }, [error]);

  function deny(cause) {
    if (cause.status !== 401 && cause.status !== 403) return false;
    setList(emptyList());
    setAuthorized(false);
    setError('');
    setStatus(cause.status === 401 ? 'unauthenticated' : 'forbidden');
    onAccountChange?.(null);
    return true;
  }
  async function initialize() {
    const ticket = ++sequence.current;
    setStatus('loading'); setError('');
    try {
      const profile = await getProfile();
      if (!alive.current || ticket !== sequence.current) return;
      if (profile?.rol !== 'ADMINISTRADOR') {
        setStatus('forbidden'); setAuthorized(false); onAccountChange?.(profile); return;
      }
      setAuthorized(true);
      await load(EMPTY_FILTERS, 1);
    } catch (cause) {
      if (alive.current && ticket === sequence.current && !deny(cause)) { setStatus('error'); setError(cause.message); }
    }
  }
  async function load(nextFilters, page) {
    const ticket = ++sequence.current;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setStatus('loading'); setError('');
    // Ocultar también datos previos mientras se comprueban otra vez los permisos.
    setList(current => ({ ...emptyList(), pagina: current.pagina }));
    try {
      let result = await listAuditoria({ ...nextFilters, pagina: page }, { signal: controller.signal });
      const lastPage = Math.max(1, Math.ceil(result.total / result.limite));
      if (page > lastPage) result = await listAuditoria({ ...nextFilters, pagina: lastPage }, { signal: controller.signal });
      if (!alive.current || ticket !== sequence.current) return;
      setList(result); setStatus('ready');
    } catch (cause) {
      if (!alive.current || ticket !== sequence.current || cause.name === 'AbortError') return;
      if (!deny(cause)) { setStatus('error'); setError(cause.message); }
    }
  }
  function search(event) {
    event.preventDefault();
    if (status === 'loading') return;
    const next = { ...draft, actor: draft.actor.trim() };
    const problem = validateAuditFilters(next);
    if (problem) { setError(problem); return; }
    setFilters(next); load(next, 1);
  }
  const loading = status === 'loading';
  const pages = Math.max(1, Math.ceil(list.total / list.limite));
  return <main className="admin-auditoria">
    <header className="home-header"><a className="brand" href="#app">Lost&Found UEx</a><a href="#app">Volver al inicio</a></header>
    <section className="card" aria-labelledby="auditoria-title">
      <span className="eyebrow">ADMINISTRACIÓN</span>
      <h1 id="auditoria-title">Auditoría administrativa</h1>
      <p className="help">Consulta quién realizó cada cambio administrativo y cuándo. Los registros son de solo lectura.</p>
      {status === 'unauthenticated' && <div role="alert" className="error"><p>Tu sesión ha caducado. Inicia sesión de nuevo.</p><a href="#inicio-sesion">Iniciar sesión</a></div>}
      {status === 'forbidden' && <p role="alert" className="error">Solo los administradores pueden consultar la auditoría.</p>}
      {error && <p ref={feedback} tabIndex={-1} className="error" role="alert">{error}</p>}
      {status === 'error' && <button type="button" onClick={() => authorized ? load(filters, list.pagina) : initialize()}>Reintentar carga</button>}
      {authorized && <form className="audit-filters" onSubmit={search} aria-label="Filtrar auditoría">
        <fieldset disabled={loading}><legend>Buscar y filtrar cambios</legend>
          <div className="audit-filter-fields">
            <div><label htmlFor="audit-actor">Actor (correo o ID de cuenta)</label><input id="audit-actor" type="search" maxLength={254} value={draft.actor} placeholder="Correo completo, parte del correo o ID"
              onChange={event => setDraft(value => ({ ...value, actor: event.target.value }))} /></div>
            <div><label htmlFor="audit-operation">Operación</label><select id="audit-operation" value={draft.operacion} onChange={event => setDraft(value => ({ ...value, operacion: event.target.value }))}>
              <option value="">Todas las operaciones</option>{Object.entries(AUDIT_OPERATIONS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></div>
            <div><label htmlFor="audit-element">Elemento</label><select id="audit-element" value={draft.elemento} onChange={event => setDraft(value => ({ ...value, elemento: event.target.value }))}>
              <option value="">Todos los elementos</option>{Object.entries(AUDIT_ELEMENTS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></div>
            <div><label htmlFor="audit-from">Desde</label><input id="audit-from" type="date" value={draft.desde} onChange={event => setDraft(value => ({ ...value, desde: event.target.value }))} /></div>
            <div><label htmlFor="audit-until">Hasta</label><input id="audit-until" type="date" value={draft.hasta} onChange={event => setDraft(value => ({ ...value, hasta: event.target.value }))} /></div>
          </div>
          <p className="help">Las fechas incluyen ambos días, según la hora de España peninsular.</p>
          <div className="actions"><button type="submit">Buscar registros</button>
            <button type="button" className="secondary" onClick={() => { setDraft(EMPTY_FILTERS); setFilters(EMPTY_FILTERS); load(EMPTY_FILTERS, 1); }}>Limpiar filtros</button>
            <button type="button" className="secondary" onClick={() => load(filters, list.pagina)}>Actualizar listado</button></div>
        </fieldset>
      </form>}
      {loading && <p role="status">Cargando auditoría…</p>}
      {status === 'ready' && <>
        <div className="cuenta-results-heading"><h2>Resultados</h2><p role="status">{list.total} {list.total === 1 ? 'registro encontrado' : 'registros encontrados'}</p></div>
        {!list.registros.length && <p className="cuenta-empty">No hay registros de auditoría que coincidan con los filtros.</p>}
        <ol className="audit-list" aria-label="Registros de auditoría">
          {list.registros.map(entry => <li key={entry.id} className="audit-entry">
            <div className="audit-entry-heading"><h3>{AUDIT_OPERATIONS[entry.operacion]} · {AUDIT_ELEMENTS[entry.elemento.tipo]}</h3>
              <time dateTime={entry.fecha}>{new Date(entry.fecha).toLocaleString('es-ES', { timeZone: 'Europe/Madrid' })}</time></div>
            <dl className="audit-metadata"><dt>Actor</dt><dd>{entry.actor.email}<span className="audit-id">ID: {entry.actor.id}</span></dd>
              <dt>Elemento afectado</dt><dd>{entry.elemento.nombre || AUDIT_ELEMENTS[entry.elemento.tipo]}<span className="audit-id">ID: {entry.elemento.id}</span></dd></dl>
            <details><summary>Ver estado anterior y posterior</summary><div className="audit-states"><AuditState title="Antes" state={entry.anterior} /><AuditState title="Después" state={entry.posterior} /></div></details>
          </li>)}
        </ol>
        <nav className="cuenta-pagination" aria-label="Paginación de auditoría">
          <button type="button" className="secondary" disabled={list.pagina <= 1} onClick={() => load(filters, list.pagina - 1)}>Anterior</button>
          <span>Página {list.pagina} de {pages}</span>
          <button type="button" className="secondary" disabled={list.pagina >= pages} onClick={() => load(filters, list.pagina + 1)}>Siguiente</button>
        </nav>
      </>}
    </section>
  </main>;
}
