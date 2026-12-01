import { useEffect, useRef, useState } from 'react';
import { getProfile } from './api/profile.js';
import { getCatalogos } from './api/catalogos.js';
import { listCuentas } from './api/cuentas.js';
import { assignConserje, listConserjes, revokeConserje } from './api/conserjes.js';

const NO_SEARCH = { email: '', cuentas: null };

/** SCRUM-73 / US-025 · Asignar Conserjes a facultades.
 * Conectada a la API de Ángel (SCRUM-143). Las reglas (cuenta activa, facultad activa,
 * solo cuentas Usuario o Conserje) las vuelve a comprobar siempre el servidor.
 */
export function AdminConserjesPage({ onAccountChange }) {
  const [status, setStatus] = useState('loading');
  const [conserjes, setConserjes] = useState([]);
  const [facultades, setFacultades] = useState([]);
  const [feedback, setFeedback] = useState(null);
  const [action, setAction] = useState(null);
  const [search, setSearch] = useState(NO_SEARCH);
  const [nuevo, setNuevo] = useState(null);
  const [busy, setBusy] = useState(false);
  const alive = useRef(false);
  const saving = useRef(false);
  const feedbackRef = useRef(null);

  useEffect(() => {
    alive.current = true;
    initialize();
    return () => { alive.current = false; };
  }, []);
  useEffect(() => { if (feedback) feedbackRef.current?.focus(); }, [feedback]);

  function deny(error) {
    if (error.status !== 401 && error.status !== 403) return false;
    setStatus(error.status === 401 ? 'unauthenticated' : 'forbidden');
    setAction(null);
    setNuevo(null);
    setFeedback(null);
    onAccountChange?.(null);
    return true;
  }

  async function initialize() {
    setStatus('loading');
    setFeedback(null);
    try {
      const account = await getProfile();
      if (!alive.current) return;
      if (account.rol !== 'ADMINISTRADOR') { setStatus('forbidden'); onAccountChange?.(account); return; }
      await load();
    } catch (error) {
      if (alive.current && !deny(error)) { setStatus('error'); setFeedback({ ok: false, text: error.message }); }
    }
  }

  async function load(savedMessage = '') {
    setStatus('loading');
    try {
      const [lista, catalogos] = await Promise.all([listConserjes(), getCatalogos()]);
      if (!alive.current) return;
      setConserjes(lista);
      // US-025-AC-01 y AC-03: solo se ofrecen facultades activas.
      setFacultades((catalogos.facultades ?? []).filter(item => item.activo));
      setStatus('ready');
      setFeedback(savedMessage ? { ok: true, text: savedMessage } : null);
    } catch (error) {
      if (!alive.current || deny(error)) return;
      setStatus('error');
      setFeedback({ ok: false, text: savedMessage
        ? `${savedMessage} No se pudo actualizar el listado. Recárgalo antes de repetir una operación.` : error.message });
    }
  }

  async function save(operation, message) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setFeedback(null);
    try {
      await operation();
      if (!alive.current) return;
      setAction(null);
      setNuevo(null);
      setSearch(NO_SEARCH);
      await load(message);
    } catch (error) {
      if (alive.current && !deny(error)) setFeedback({ ok: false, text: error.message });
    } finally {
      saving.current = false;
      if (alive.current) setBusy(false);
    }
  }

  async function searchCuentas(event) {
    event.preventDefault();
    const email = search.email.trim();
    if (!email) { setFeedback({ ok: false, text: 'Escribe el correo, o parte del correo, de la cuenta.' }); return; }
    setBusy(true);
    setFeedback(null);
    setNuevo(null);
    try {
      // Solo cuentas activas con rol Usuario: un Administrador debe dejar de serlo antes (US-024).
      const result = await listCuentas({ email, rol: 'USUARIO', activo: true, limite: 10 });
      if (alive.current) setSearch({ email: search.email, cuentas: result.cuentas });
    } catch (error) {
      if (alive.current && !deny(error)) setFeedback({ ok: false, text: error.message });
    } finally {
      if (alive.current) setBusy(false);
    }
  }

  function confirmAction(event) {
    event.preventDefault();
    if (action.kind === 'quitar') {
      save(() => revokeConserje(action.conserje.id),
        `${action.conserje.email} ya no es Conserje. Su cuenta vuelve a ser de Usuario y conserva su historial.`);
      return;
    }
    if (!action.facultadId) { setFeedback({ ok: false, text: 'Selecciona una facultad activa.' }); return; }
    if (action.facultadId === action.conserje.facultad?.id) { setFeedback({ ok: false, text: 'Selecciona una facultad diferente a la actual.' }); return; }
    save(() => assignConserje(action.conserje.id, action.facultadId), 'Facultad del Conserje actualizada correctamente.');
  }

  function confirmNuevo(event) {
    event.preventDefault();
    if (!nuevo.facultadId) { setFeedback({ ok: false, text: 'Selecciona una facultad activa.' }); return; }
    save(() => assignConserje(nuevo.cuenta.id, nuevo.facultadId), `${nuevo.cuenta.email} ya es Conserje de su facultad.`);
  }

  const facultadOptions = <>
    <option value="">Selecciona una facultad</option>
    {facultades.map(item => <option key={item.id} value={item.id}>{item.nombre}</option>)}
  </>;

  return (
    <main className="admin-cuentas">
      <header className="home-header">
        <a className="brand" href="#app">Lost&Found UEx</a>
        <a href="#app">Volver al inicio</a>
      </header>
      <section className="card" aria-labelledby="conserjes-title">
        <span className="eyebrow">ADMINISTRACIÓN</span>
        <h1 id="conserjes-title">Conserjes y facultades</h1>
        <p className="help">Cada Conserje trabaja en una sola facultad. Cambiar o quitar una asignación no borra sus hallazgos, avisos ni solicitudes.</p>
        {status === 'unauthenticated' && <div role="alert" className="error"><p>Tu sesión ha caducado. Inicia sesión de nuevo.</p><a href="#inicio-sesion">Iniciar sesión</a></div>}
        {status === 'forbidden' && <p role="alert" className="error">Solo los administradores pueden gestionar las asignaciones de Conserjes.</p>}
        {feedback && <p ref={feedbackRef} tabIndex={-1} role={feedback.ok ? 'status' : 'alert'}
          className={`cuenta-feedback ${feedback.ok ? 'success' : 'error'}`}>{feedback.text}</p>}
        {status === 'error' && <button type="button" disabled={busy} onClick={initialize}>Reintentar carga</button>}
        {status === 'loading' && <p role="status">Cargando asignaciones…</p>}

        {status === 'ready' && <>
          <div className="cuenta-results-heading"><h2>Conserjes actuales</h2>
            <p role="status">{conserjes.length} {conserjes.length === 1 ? 'Conserje' : 'Conserjes'}</p></div>
          {!conserjes.length && <p className="cuenta-empty">Todavía no hay ningún Conserje asignado.</p>}
          <ul className="cuenta-list" aria-label="Conserjes y su facultad" aria-busy={busy}>
            {conserjes.map(conserje => <li key={conserje.id} className="cuenta-item">
              <div className="cuenta-info"><h3>{conserje.email}</h3>
                <div className="cuenta-badges">
                  <span className="cuenta-role">{conserje.facultad?.nombre ?? 'Sin facultad asignada'}</span>
                  {!conserje.activo && <span className="estado catalogo-inactivo">Cuenta inactiva</span>}
                </div>
              </div>
              <div className="cuenta-item-actions">
                <button type="button" className="secondary" disabled={busy || !conserje.activo}
                  aria-label={`Cambiar facultad de ${conserje.email}`}
                  onClick={() => { setFeedback(null); setAction({ kind: 'cambiar', conserje, facultadId: conserje.facultad?.id ?? '' }); }}>Cambiar facultad</button>
                <button type="button" className="secondary" disabled={busy}
                  aria-label={`Quitar el rol Conserje a ${conserje.email}`}
                  onClick={() => { setFeedback(null); setAction({ kind: 'quitar', conserje }); }}>Quitar rol Conserje</button>
              </div>
            </li>)}
          </ul>

          {action && <section className="cuenta-confirm" aria-labelledby="conserje-action-title">
            <h2 id="conserje-action-title">{action.kind === 'cambiar' ? 'Cambiar facultad' : 'Quitar rol Conserje'}</h2>
            <p className="cuenta-target">{action.conserje.email}</p>
            <form onSubmit={confirmAction}>
              <fieldset disabled={busy}>
                {action.kind === 'cambiar' ? <>
                  <label htmlFor="conserje-facultad">Nueva facultad</label>
                  <select id="conserje-facultad" value={action.facultadId}
                    onChange={event => setAction(current => ({ ...current, facultadId: event.target.value }))}>{facultadOptions}</select>
                  <p className="help">Desde ese momento solo podrá gestionar los hallazgos y las solicitudes de la nueva facultad.</p>
                </> : <p>La cuenta volverá a ser de Usuario y dejará de gestionar hallazgos y solicitudes. Conservará sus publicaciones y su historial.</p>}
                <div className="actions">
                  <button type="submit">{busy ? 'Guardando…' : action.kind === 'cambiar' ? 'Confirmar cambio de facultad' : 'Confirmar y quitar el rol'}</button>
                  <button type="button" className="secondary" onClick={() => setAction(null)}>Cancelar</button>
                </div>
              </fieldset>
            </form>
          </section>}

          <section className="cuenta-confirm" aria-labelledby="conserje-nuevo-title">
            <h2 id="conserje-nuevo-title">Asignar un nuevo Conserje</h2>
            <p className="help">Busca una cuenta activa con rol Usuario. Si la cuenta es de un administrador, primero hay que quitarle ese rol en la gestión de cuentas.</p>
            <form onSubmit={searchCuentas} aria-label="Buscar cuenta para hacerla Conserje">
              <fieldset disabled={busy}>
                <label htmlFor="conserje-email">Correo de la cuenta</label>
                <input id="conserje-email" type="search" maxLength={254} value={search.email}
                  onChange={event => setSearch({ email: event.target.value, cuentas: null })} />
                <div className="actions"><button type="submit">Buscar cuenta</button></div>
              </fieldset>
            </form>
            {search.cuentas && !search.cuentas.length && <p className="cuenta-empty">No hay cuentas activas de Usuario con ese correo.</p>}
            {search.cuentas?.length > 0 && <ul className="cuenta-list" aria-label="Cuentas encontradas">
              {search.cuentas.map(cuenta => <li key={cuenta.id} className="cuenta-item">
                <div className="cuenta-info"><h3>{cuenta.email}</h3></div>
                <div className="cuenta-item-actions">
                  <button type="button" className="secondary" disabled={busy} aria-label={`Elegir ${cuenta.email}`}
                    onClick={() => { setFeedback(null); setNuevo({ cuenta, facultadId: '' }); }}>Elegir</button>
                </div>
              </li>)}
            </ul>}
            {nuevo && <form onSubmit={confirmNuevo}>
              <fieldset disabled={busy}>
                <p className="cuenta-target">{nuevo.cuenta.email}</p>
                <label htmlFor="conserje-nuevo-facultad">Facultad asignada</label>
                <select id="conserje-nuevo-facultad" value={nuevo.facultadId}
                  onChange={event => setNuevo(current => ({ ...current, facultadId: event.target.value }))}>{facultadOptions}</select>
                <div className="actions">
                  <button type="submit">{busy ? 'Guardando…' : 'Asignar como Conserje'}</button>
                  <button type="button" className="secondary" onClick={() => setNuevo(null)}>Cancelar</button>
                </div>
              </fieldset>
            </form>}
          </section>
        </>}
      </section>
    </main>
  );
}
