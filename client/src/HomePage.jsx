import { LogoutButton } from './LogoutButton.jsx';

// Mejora del frontend: el «resguardo» de objetos perdidos es el motivo visual de la portada.

const pasos = [
  ['Publica', 'Si encuentras algo, publícalo con fotos y el lugar donde apareció. Si lo pierdes, crea un aviso.'],
  ['Busca', 'Filtra los hallazgos del campus por categoría, facultad y fecha, o consulta los avisos de pérdida.'],
  ['Recupera', 'Solicita el objeto con detalles que solo conoce su dueño. Conserjería lo comprueba y te avisa.'],
];

const accionesPrincipales = [
  ['#buscar-hallazgos', 'Buscar un objeto', 'Mira lo que ya se ha entregado en el campus.', 'ticket-buscar'],
  ['#publicar-hallazgo', 'He encontrado algo', 'Publícalo para que su dueño pueda reclamarlo.', 'ticket-encontrado'],
  ['#publicar-aviso', 'He perdido algo', 'Crea un aviso con lo que recuerdes del objeto.', 'ticket-perdido'],
];

function accesos(rol) {
  const lista = [
    ['Objetos encontrados', [
      ['#buscar-hallazgos', 'Buscar hallazgos'],
      ['#publicar-hallazgo', 'Publicar un hallazgo'],
      ['#mis-hallazgos', 'Mis hallazgos'],
    ]],
    ['Avisos de pérdida', [
      ['#publicar-aviso', 'Publicar un aviso de pérdida'],
      ['#feed-avisos', 'Consultar avisos de pérdida'],
      ['#mis-avisos', 'Mis avisos de pérdida'],
      ['#cerrar-avisos', 'Cerrar mis avisos'],
    ]],
    ['Mi actividad', [
      ['#mis-solicitudes', 'Mis solicitudes de recuperación'],
      ['#mis-reportes', 'Mis reportes'],
      ...(rol === 'USUARIO' ? [['#historial-recuperacion', 'Historial de mis solicitudes']] : []),
      ['#perfil', 'Acceder a mi perfil'],
    ]],
  ];
  if (rol === 'CONSERJE') {
    lista.push(['Conserjería', [
      ['#revisar-solicitudes', 'Revisar solicitudes de recuperación'],
      ['#historial-recuperacion', 'Historial de recuperación de mi facultad'],
    ]]);
  }
  if (rol === 'ADMINISTRADOR') {
    lista.push(['Administración', [
      ['#administrar-catalogos', 'Gestionar catálogos'],
      ['#administrar-cuentas', 'Gestionar cuentas y roles'],
      ['#administrar-conserjes', 'Asignar Conserjes a facultades'],
      ['#moderar-reportes', 'Moderar reportes'],
      ['#auditoria', 'Consultar auditoría'],
      ['#historial-recuperacion', 'Historial de recuperación'],
    ]]);
  }
  return lista;
}

/** Resguardo de ejemplo de la portada. Es decorativo y usa datos ficticios. */
function Resguardo() {
  return (
    <div className="resguardo" aria-hidden="true">
      <span className="resguardo-ojal" />
      <p className="resguardo-numero">Resguardo nº 0427</p>
      <dl>
        <div><dt>Objeto</dt><dd>Paraguas azul plegable</dd></div>
        <div><dt>Apareció en</dt><dd>Biblioteca de la Facultad de Ciencias</dd></div>
        <div><dt>Entregado</dt><dd>Conserjería, 3 de diciembre</dd></div>
      </dl>
      <p className="resguardo-estado">Esperando a su dueño</p>
    </div>
  );
}

/** Portada pública y panel de inicio de la persona autenticada. */
export function HomePage({
  user,
  demo = false,
  conShell = false,
  onLogout,
  onDemo,
  notice,
  noticeError = false,
}) {
  const aviso = notice && (
    <p className={noticeError ? 'error callout' : 'success callout'} role={noticeError ? 'alert' : 'status'}>
      {notice}
    </p>
  );

  if (user) {
    return (
      <main className="home dashboard">
        {!conShell && (
          <header className="home-header">
            <a className="brand" href="#app">Lost&Found UEx</a>
            <LogoutButton demo={demo} onLogout={onLogout} />
          </header>
        )}
        {aviso}
        {demo && (
          <p className="demo-banner" role="status">
            Demostración visual: no hay una sesión real ni se
            envían peticiones de acceso o cierre.
          </p>
        )}
        <section className="dashboard-intro" aria-labelledby="home-title">
          <h1 id="home-title">¿Qué quieres hacer hoy?</h1>
          <p className="help">
            Bienvenido: <strong>{user.email}</strong>
          </p>
        </section>

        {!demo && (
          <>
            <nav className="tickets" aria-label="Acciones principales">
              {accionesPrincipales.map(([destino, titulo, texto, clase]) => (
                <a key={destino} className={`ticket ${clase}`} href={destino}>
                  <span className="ticket-titulo">{titulo}</span>
                  <span className="ticket-texto">{texto}</span>
                </a>
              ))}
            </nav>

            <section className="indice" aria-label="Espacios de la plataforma">
              {accesos(user.rol).map(([titulo, enlaces]) => (
                <div className="indice-grupo" key={titulo}>
                  <h2>{titulo}</h2>
                  <ul>
                    {enlaces.map(([destino, texto]) => (
                      <li key={destino}><a href={destino}>{texto}</a></li>
                    ))}
                  </ul>
                </div>
              ))}
            </section>
          </>
        )}
        {!conShell && <footer>Lost&Found UEx, proyecto académico de GPS</footer>}
      </main>
    );
  }

  return (
    <main className="home landing">
      <header className="home-header">
        <a className="brand" href="#portada">
          <span className="marca" aria-hidden="true" /> Lost&Found UEx
        </a>
        <nav aria-label="Acceso a tu cuenta">
          <a href="#inicio-sesion">Iniciar sesión</a>
          <a className="button-link" href="#registro">
            Crear cuenta
          </a>
        </nav>
      </header>

      {aviso}

      <section className="portada" aria-labelledby="home-title">
        <div className="portada-texto">
          <h1 id="home-title">
            Que perder algo sea solo el principio de encontrarlo.
          </h1>
          <p>
            Un punto de encuentro para ayudar a que los objetos
            vuelvan a sus dueños.
          </p>
          <div className="hero-actions">
            <a className="button-link" href="#inicio-sesion">
              Entrar en mi cuenta
            </a>
            <a href="#registro">
              Quiero registrarme
            </a>
          </div>
          {onDemo && (
            <button className="demo-link" type="button" onClick={onDemo}>
              Ver demostración sin API
            </button>
          )}
        </div>
        <Resguardo />
      </section>

      <section className="pasos" aria-labelledby="pasos-title">
        <h2 id="pasos-title">Cómo funciona</h2>
        <ol>
          {pasos.map(([titulo, texto]) => (
            <li key={titulo}>
              <h3>{titulo}</h3>
              <p>{texto}</p>
            </li>
          ))}
        </ol>
      </section>

      <footer>
        Lost&Found UEx, proyecto académico de GPS en la Universidad de Extremadura
      </footer>
    </main>
  );
}
