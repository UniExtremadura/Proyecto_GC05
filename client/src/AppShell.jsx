import { useEffect, useRef } from 'react';
import { LogoutButton } from './LogoutButton.jsx';

// Mejora del frontend: cabecera común con la navegación de la aplicación.
// El rol solo decide qué enlaces se muestran; cada pantalla y la API siguen
// comprobando los permisos con la sesión real.
const ROL_KEY = 'lostfound.rol';

export function recordarRol(rol) {
  try {
    if (rol) window.sessionStorage?.setItem(ROL_KEY, rol);
    else window.sessionStorage?.removeItem(ROL_KEY);
  } catch { /* almacenamiento no disponible: solo se pierden los menús por rol */ }
}

export function rolRecordado() {
  try { return window.sessionStorage?.getItem(ROL_KEY) ?? null; } catch { return null; }
}

function grupos(rol) {
  const lista = [
    ['Hallazgos', [
      ['#buscar-hallazgos', 'Buscar hallazgos'],
      ['#publicar-hallazgo', 'Publicar un hallazgo'],
      ['#mis-hallazgos', 'Mis hallazgos'],
    ]],
    ['Avisos', [
      ['#feed-avisos', 'Consultar avisos'],
      ['#publicar-aviso', 'Publicar un aviso'],
      ['#mis-avisos', 'Mis avisos'],
      ['#cerrar-avisos', 'Cerrar mis avisos'],
    ]],
    ['Mi actividad', [
      ['#mis-solicitudes', 'Mis solicitudes'],
      ['#mis-reportes', 'Mis reportes'],
      ...(rol === 'USUARIO' ? [['#historial-recuperacion', 'Historial de mis solicitudes']] : []),
    ]],
  ];
  if (rol === 'CONSERJE') {
    lista.push(['Conserjería', [
      ['#revisar-solicitudes', 'Revisar solicitudes'],
      ['#historial-recuperacion', 'Historial de mi facultad'],
    ]]);
  }
  if (rol === 'ADMINISTRADOR') {
    lista.push(['Administración', [
      ['#administrar-catalogos', 'Catálogos'],
      ['#administrar-cuentas', 'Cuentas y roles'],
      ['#administrar-conserjes', 'Conserjes y facultades'],
      ['#moderar-reportes', 'Moderar reportes'],
      ['#auditoria', 'Auditoría'],
      ['#historial-recuperacion', 'Historial de recuperación'],
    ]]);
  }
  return lista;
}

/** Marco común de las pantallas con sesión: cabecera, menú por rol y pie. */
export function AppShell({ hash, rol, email, demo = false, onLogout, children }) {
  const navRef = useRef(null);

  // Al cambiar de pantalla se cierran los desplegables abiertos.
  useEffect(() => {
    navRef.current?.querySelectorAll('details[open]').forEach(d => d.removeAttribute('open'));
  }, [hash]);

  function cerrarOtros(event) {
    if (!event.currentTarget.open) return;
    navRef.current?.querySelectorAll('details[open]').forEach(d => {
      if (d !== event.currentTarget) d.removeAttribute('open');
    });
  }

  return (
    <div className="app-shell">
      <a className="skip-link" href="#contenido" onClick={event => {
        event.preventDefault();
        const main = document.querySelector('.app-shell > main');
        if (!main) return;
        main.setAttribute('tabindex', '-1');
        main.focus();
      }}>Saltar al contenido</a>
      <header className="topbar">
        <div className="topbar-inner">
          <a className="topbar-brand" href="#app" aria-label="Lost&Found UEx, inicio">
            <span className="marca" aria-hidden="true" />
            <span>Lost&Found <strong>UEx</strong></span>
          </a>
          <nav className="topbar-nav" aria-label="Navegación principal" ref={navRef}>
            {grupos(rol).map(([titulo, enlaces]) => {
              const activo = enlaces.some(([destino]) => destino === hash);
              return (
                <details key={titulo} className={activo ? 'nav-group active' : 'nav-group'} onToggle={cerrarOtros}>
                  <summary>{titulo}</summary>
                  <ul>
                    {enlaces.map(([destino, texto]) => (
                      <li key={destino}>
                        <a href={destino} aria-current={destino === hash ? 'page' : undefined}>{texto}</a>
                      </li>
                    ))}
                  </ul>
                </details>
              );
            })}
          </nav>
          <div className="topbar-account">
            <a href="#perfil" className="topbar-profile" aria-current={hash === '#perfil' ? 'page' : undefined}
              title={email ?? undefined}>
              <span className="avatar" aria-hidden="true">{(email ?? '?').charAt(0).toUpperCase()}</span>
              <span>Mi perfil</span>
            </a>
            <LogoutButton demo={demo} onLogout={onLogout} />
          </div>
        </div>
      </header>
      {children}
      <footer className="app-footer">Lost&Found UEx, proyecto académico de GPS en la Universidad de Extremadura</footer>
    </div>
  );
}
