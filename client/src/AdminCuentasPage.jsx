import { useEffect, useRef, useState } from 'react';
import { getProfile } from './api/profile.js';
import { changeCuentaActivo, changeCuentaRol, listCuentas } from './api/cuentas.js';

const EMPTY_FILTERS = { email: '', rol: '', activo: '' };
const ROLES = { USUARIO: 'Usuario', CONSERJE: 'Conserje', ADMINISTRADOR: 'Administrador' };
const isSameId = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
function formatDate(value) {
  const date = new Date(value);
  return value && Number.isFinite(date.getTime()) ? date.toLocaleDateString('es-ES', { timeZone: 'Europe/Madrid' }) : 'No disponible';
}

/** SCRUM-138 / US-024. Listado y acciones conectados a la API de Ángel, sin modificarla.
 * El perfil identifica la propia cuenta incluso tras recargar la URL. La API sigue siendo
 * responsable de impedir la autodesactivación y proteger al último administrador activo.
 */
export function AdminCuentasPage({ onAccountChange }) {
  const [profile, setProfile] = useState(null);
  const [draft, setDraft] = useState(EMPTY_FILTERS);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [list, setList] = useState({ cuentas: [], total: 0, pagina: 1, limite: 20 });
  const [status, setStatus] = useState('loading');
  const [feedback, setFeedback] = useState(null);
  const [action, setAction] = useState(null);
  const [busy, setBusy] = useState(false);
  const alive = useRef(false);
  const sequence = useRef(0);
  const saving = useRef(false);
  const feedbackRef = useRef(null);
  const actionHeading = useRef(null);
  const searchHeading = useRef(null);

  useEffect(() => {
    alive.current = true;
    initialize();
    return () => { alive.current = false; sequence.current += 1; };
  }, []);
  useEffect(() => { if (feedback) feedbackRef.current?.focus(); }, [feedback]);
  useEffect(() => { if (action) actionHeading.current?.focus(); }, [action?.account.id, action?.kind]);

  async function initialize() {
    setStatus('loading');
    setFeedback(null);
    try {
      // No confiar en el usuario que App tenga en memoria para identificar la cuenta actual.
      const account = await getProfile();
      if (!alive.current) return;
      setProfile(account);
      if (account.rol !== 'ADMINISTRADOR') { setStatus('forbidden'); onAccountChange?.(account); return; }
      await loadList(filters, 1);
    } catch (error) {
      if (alive.current && !deny(error)) { setStatus('error'); setFeedback({ ok: false, text: error.message }); }
    }
  }

  function deny(error) {
    if (error.status !== 401 && error.status !== 403) return false;
    setStatus(error.status === 401 ? 'unauthenticated' : 'forbidden');
    setList({ cuentas: [], total: 0, pagina: 1, limite: 20 });
    setAction(null);
    setFeedback(null);
    // Evitar que la portada conserve accesos administrativos después de una revocación.
    onAccountChange?.(null);
    return true;
  }

  async function loadList(nextFilters, page, savedMessage = '') {
    const ticket = ++sequence.current;
    setStatus('loading');
    setAction(null);
    setFeedback(null);
    try {
      let result = await listCuentas({ ...nextFilters, pagina: page });
      // Si una desactivación elimina el último resultado del filtro, volver a una página válida.
      const lastPage = Math.max(1, Math.ceil(result.total / result.limite));
      if (result.pagina > lastPage) result = await listCuentas({ ...nextFilters, pagina: lastPage });
      if (!alive.current || sequence.current !== ticket) return;
      setList(result);
      setStatus('ready');
      if (savedMessage) setFeedback({ ok: true, text: savedMessage });
    } catch (error) {
      if (!alive.current || sequence.current !== ticket) return;
      if (!deny(error)) {
        setStatus('error');
        setFeedback({ ok: false, text: savedMessage
          ? `${savedMessage} No se pudo actualizar el listado. Recárgalo antes de repetir una operación.` : error.message });
      }
    }
  }

  function applyFilters(event) {
    event.preventDefault();
    if (busy || status === 'loading') return;
    const next = { ...draft, email: draft.email.trim() };
    if (next.email.length > 254) { setFeedback({ ok: false, text: 'El correo de búsqueda no puede superar los 254 caracteres.' }); return; }
    setFilters(next);
    loadList(next, 1);
  }
  function resetFilters() {
    setDraft(EMPTY_FILTERS);
    setFilters(EMPTY_FILTERS);
    loadList(EMPTY_FILTERS, 1);
  }
  function openAction(account, kind) {
    setFeedback(null);
    setAction({ account, kind, rol: account.rol });
  }
  function cancel() {
    setAction(null);
    searchHeading.current?.focus();
  }

  async function confirmAction(event) {
    event.preventDefault();
    if (saving.current) return;
    if (action.kind === 'rol' && action.rol === action.account.rol) {
      setFeedback({ ok: false, text: 'Selecciona un rol diferente al actual.' }); return;
    }
    saving.current = true;
    setBusy(true);
    setFeedback(null);
    try {
      const saved = action.kind === 'rol'
        ? await changeCuentaRol(action.account.id, action.rol)
        : await changeCuentaActivo(action.account.id, !action.account.activo);
      if (!alive.current) return;
      if (isSameId(saved.id, profile.id) && saved.rol !== 'ADMINISTRADOR') {
        const account = { ...profile, ...saved };
        setProfile(account);
        onAccountChange?.(account);
        setAction(null);
        setList({ cuentas: [], total: 0, pagina: 1, limite: 20 });
        setStatus('demoted');
        return;
      }
      const message = action.kind === 'rol' ? 'Rol actualizado correctamente.'
        : action.account.activo ? 'Cuenta desactivada. Sus sesiones se han cerrado y sus datos históricos se conservan.'
          : 'Cuenta activada correctamente.';
      await loadList(filters, list.pagina, message);
    } catch (error) {
      if (alive.current && !deny(error)) setFeedback({ ok: false, text: error.message });
    } finally {
      saving.current = false;
      if (alive.current) setBusy(false);
    }
  }

  const totalPages = Math.max(1, Math.ceil(list.total / list.limite));
  const disabled = busy || status === 'loading';
  const allowed = status === 'ready' || status === 'loading' && profile?.rol === 'ADMINISTRADOR' || status === 'error' && profile?.rol === 'ADMINISTRADOR';

  return (
    <main className="admin-cuentas">
      <header className="home-header">
        <a className="brand" href="#app">Lost&Found UEx</a>
        <a href="#app">Volver al inicio</a>
      </header>
      <section className="card" aria-labelledby="cuentas-title">
        <span className="eyebrow">ADMINISTRACIÓN</span>
        <h1 id="cuentas-title">Cuentas y roles</h1>
        <p className="help">Busca una cuenta y gestiona su acceso. Desactivar conserva sus publicaciones y su historial.</p>
        {status === 'unauthenticated' && <div role="alert" className="error"><p>Tu sesión ha caducado. Inicia sesión de nuevo.</p><a href="#inicio-sesion">Iniciar sesión</a></div>}
        {status === 'forbidden' && <p role="alert" className="error">Solo los administradores pueden gestionar las cuentas.</p>}
        {status === 'demoted' && <p role="status" className="success">Tu rol se ha cambiado a Usuario. Ya no tienes acceso a la administración de cuentas.</p>}
        {feedback && <p ref={feedbackRef} tabIndex={-1} role={feedback.ok ? 'status' : 'alert'}
          className={`cuenta-feedback ${feedback.ok ? 'success' : 'error'}`}>{feedback.text}</p>}
        {status === 'error' && <button type="button" disabled={busy} onClick={() => {
          if (profile?.rol === 'ADMINISTRADOR') loadList(filters, list.pagina);
          else initialize();
        }}>Reintentar carga</button>}
        {allowed && <>
          <form className="cuenta-filters" onSubmit={applyFilters} aria-label="Buscar cuentas">
            <fieldset disabled={disabled}>
              <legend>Buscar y filtrar</legend>
              <div className="cuenta-filter-fields">
                <div><label htmlFor="cuenta-email">Buscar por correo</label>
                  <input id="cuenta-email" type="search" maxLength={254} placeholder="Correo completo o parte del correo"
                    value={draft.email} onChange={event => setDraft(current => ({ ...current, email: event.target.value }))} /></div>
                <div><label htmlFor="cuenta-rol-filter">Rol</label>
                  <select id="cuenta-rol-filter" value={draft.rol} onChange={event => setDraft(current => ({ ...current, rol: event.target.value }))}>
                    <option value="">Todos los roles</option>{Object.entries(ROLES).map(([key, title]) => <option key={key} value={key}>{title}</option>)}
                  </select></div>
                <div><label htmlFor="cuenta-estado-filter">Estado</label>
                  <select id="cuenta-estado-filter" value={draft.activo} onChange={event => setDraft(current => ({ ...current, activo: event.target.value }))}>
                    <option value="">Todos los estados</option><option value="true">Activas</option><option value="false">Inactivas</option>
                  </select></div>
              </div>
              <div className="actions"><button type="submit">Buscar cuentas</button>
                <button type="button" className="secondary" onClick={resetFilters}>Limpiar filtros</button>
                <button type="button" className="secondary" onClick={() => loadList(filters, list.pagina)}>Actualizar listado</button></div>
            </fieldset>
          </form>
          <p className="help">El rol Conserje se asigna y revoca desde la <a href="#administrar-conserjes">gestión de asignaciones de facultades</a>.</p>
        </>}
        {status === 'loading' && <p role="status">Cargando cuentas…</p>}
        {status === 'ready' && <>
          <div className="cuenta-results-heading"><h2 ref={searchHeading} tabIndex={-1}>Resultados</h2>
            <p role="status">{list.total} {list.total === 1 ? 'cuenta encontrada' : 'cuentas encontradas'}</p></div>
          {!list.cuentas.length && <p className="cuenta-empty">No hay cuentas que coincidan con los filtros.</p>}
          <ul className="cuenta-list" aria-label="Listado de cuentas" aria-busy={busy}>
            {list.cuentas.map(account => {
              const own = isSameId(account.id, profile.id);
              return <li key={account.id} className="cuenta-item">
                <div className="cuenta-info"><h3>{account.email}</h3>
                  <div className="cuenta-badges"><span className={`estado ${account.activo ? 'estado-activo' : 'catalogo-inactivo'}`}>{account.activo ? 'Activa' : 'Inactiva'}</span>
                    <span className="cuenta-role">{ROLES[account.rol] ?? account.rol}</span>{own && <span className="cuenta-own">Tu cuenta</span>}</div>
                  <p className="help">Alta: <time dateTime={account.createdAt}>{formatDate(account.createdAt)}</time></p>
                  {account.rol === 'CONSERJE' && <p className="help">El rol de esta cuenta se gestiona en las asignaciones de facultades.</p>}
                  {own && <p className="help" id="cuenta-own-help">No puedes desactivar tu propia cuenta.</p>}
                </div>
                <div className="cuenta-item-actions">
                  <button type="button" className="secondary" disabled={busy || account.rol === 'CONSERJE'}
                    aria-label={`Cambiar rol de ${account.email}`} onClick={() => openAction(account, 'rol')}>Cambiar rol</button>
                  <button type="button" className="secondary" disabled={busy || own}
                    aria-describedby={own ? 'cuenta-own-help' : undefined}
                    aria-label={`${account.activo ? 'Desactivar' : 'Activar'} ${account.email}`}
                    onClick={() => openAction(account, 'estado')}>{account.activo ? 'Desactivar cuenta' : 'Activar cuenta'}</button>
                </div>
              </li>;
            })}
          </ul>
          {list.total > 0 && <nav className="cuenta-pagination" aria-label="Páginas de cuentas">
            <button type="button" className="secondary" disabled={busy || list.pagina <= 1} onClick={() => loadList(filters, list.pagina - 1)}>Anterior</button>
            <span>Página {list.pagina} de {totalPages}</span>
            <button type="button" className="secondary" disabled={busy || list.pagina >= totalPages} onClick={() => loadList(filters, list.pagina + 1)}>Siguiente</button>
          </nav>}
        </>}
        {action && status === 'ready' && <section className="cuenta-confirm" aria-labelledby="cuenta-action-title">
          <h2 id="cuenta-action-title" tabIndex={-1} ref={actionHeading}>
            {action.kind === 'rol' ? 'Cambiar rol' : action.account.activo ? 'Desactivar cuenta' : 'Activar cuenta'}</h2>
          <p className="cuenta-target">{action.account.email}</p>
          <form onSubmit={confirmAction}>
            <fieldset disabled={busy}>
              {action.kind === 'rol' ? <>
                <label htmlFor="cuenta-new-rol">Nuevo rol</label>
                <select id="cuenta-new-rol" value={action.rol} onChange={event => setAction(current => ({ ...current, rol: event.target.value }))}>
                  <option value="USUARIO">Usuario</option><option value="ADMINISTRADOR">Administrador</option>
                </select>
                <p className="help">Cambiar el rol modifica los permisos de la cuenta inmediatamente. El último administrador activo está protegido.</p>
                {isSameId(action.account.id, profile.id) && action.rol !== 'ADMINISTRADOR' &&
                  <p className="aviso-legal">Estás cambiando tu propio rol. Si confirmas, perderás el acceso a la administración.</p>}
              </> : <p>{action.account.activo
                ? 'Se cerrarán las sesiones de esta cuenta y no podrá iniciar sesión. Sus publicaciones, solicitudes e historial se conservarán.'
                : 'La cuenta podrá volver a iniciar sesión con sus credenciales.'}</p>}
              <div className="actions"><button type="submit" disabled={busy || action.kind === 'rol' && action.rol === action.account.rol}>
                {busy ? 'Guardando…' : action.kind === 'rol' ? 'Confirmar cambio de rol' : action.account.activo ? 'Confirmar desactivación' : 'Confirmar activación'}</button>
                <button type="button" className="secondary" onClick={cancel}>Cancelar</button></div>
            </fieldset>
          </form>
        </section>}
      </section>
    </main>
  );
}
