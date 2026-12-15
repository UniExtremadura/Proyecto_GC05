
import { useEffect, useState } from 'react';
import { RegistrationForm } from './RegistrationForm.jsx';
import { LoginForm } from './LoginForm.jsx';
import { ProfilePage } from './ProfilePage.jsx';
import { HomePage } from './HomePage.jsx';
import { ForgotPasswordForm, ResetPasswordForm } from './RecoveryForms.jsx';
import { PublishFindingPage } from './PublishFindingPage.jsx';
import { SearchFindingsPage } from './SearchFindingsPage.jsx';
import { MyFindingsPage } from './MyFindingsPage.jsx';
import { PublishLostNoticePage } from './PublishLostNoticePage.jsx';
import { FeedAvisosPage } from './FeedAvisosPage.jsx';
import { CloseNoticesPage } from './CloseNoticesPage.jsx';
import { MyLostNoticesPage } from './MyLostNoticesPage.jsx';
import { MyRequestsPage } from './MyRequestsPage.jsx';
import { ReviewRequestsPage } from './ReviewRequestsPage.jsx';
import { AdminCatalogosPage } from './AdminCatalogosPage.jsx';
import { AdminCuentasPage } from './AdminCuentasPage.jsx';
import { AdminAuditoriaPage } from './AdminAuditoriaPage.jsx';
import { AdminConserjesPage } from './AdminConserjesPage.jsx';
import { HistorialPage } from './HistorialPage.jsx';
import { ReportesPage } from './ReportesPage.jsx';
import { ACCOUNT_DEACTIVATED_MESSAGE } from './api/login.js';
import { AppShell, recordarRol, rolRecordado } from './AppShell.jsx';

const PUBLIC_HASHES = new Set(['', '#portada', '#registro', '#inicio-sesion', '#recuperar-contrasena']);

/** Navegación de registro, inicio de sesión, perfil y cierre de sesión. */
export function App() {
  const [hash, setHash] = useState(() => window.location.hash);
  const [user, setUserState] = useState(null);
  const [demo, setDemo] = useState(false);
  const [notice, setNotice] = useState('');
  const [accountDisabled, setAccountDisabled] = useState(false);
  // El rol se recuerda en la pestaña para mantener el menú al recargar; no da permisos.
  const setUser = account => {
    setUserState(account);
    recordarRol(account?.rol ?? null);
  };
  const privateRoute = !PUBLIC_HASHES.has(hash) && !hash.startsWith('#restablecer-contrasena');
  const watchSession = !demo && !accountDisabled && (!!user || privateRoute);

  useEffect(() => {
    if (!watchSession || typeof EventSource !== 'function') return;
    const events = new EventSource('/api/auth/notifications');
    const deactivated = () => {
      events.close();
      setUser(null);
      setDemo(false);
      setAccountDisabled(true);
      setNotice(`Tu cuenta se ha desactivado. ${ACCOUNT_DEACTIVATED_MESSAGE}`);
      window.history.replaceState(null, '', '#portada');
      setHash('#portada');
    };
    const ended = () => {
      events.close();
      setUser(null);
      setNotice('Tu sesión ha finalizado. Inicia sesión de nuevo.');
      window.history.replaceState(null, '', '#portada');
      setHash('#portada');
    };
    events.addEventListener('account-deactivated', deactivated);
    events.addEventListener('session-ended', ended);
    return () => events.close();
  }, [watchSession, user?.id]);

  useEffect(() => {
    const update = () => setHash(window.location.hash);
    window.addEventListener('hashchange', update);

    return () => window.removeEventListener('hashchange', update);
  }, []);

  useEffect(() => {
    window.scrollTo?.(0, 0);
  }, [hash]);

  function navigate(destination) {
    window.location.hash = destination;
    setHash(destination);
  }

  function authenticated(account) {
    setUser(account);
    setDemo(false);
    setNotice('');
    setAccountDisabled(false);
    navigate('#app');
  }

  function closed() {
    setUser(null);
    setNotice(
      demo
        ? 'Demostración terminada. Puedes iniciar sesión o crear una cuenta.'
        : 'Sesión cerrada correctamente.',
    );
    setDemo(false);

    window.history.replaceState(null, '', '#portada');
    setHash('#portada');
  }

  function preview() {
    setUser({
      id: 'demo',
      email: 'demo@example.com',
      rol: 'USUARIO',
    });
    setDemo(true);
    setNotice('');
    navigate('#app');
  }

  function privada(page) {
    return (
      <AppShell hash={hash} rol={user?.rol ?? rolRecordado()} email={user?.email} demo={demo} onLogout={closed}>
        {page}
      </AppShell>
    );
  }

  // Los enlaces del correo deben abrirse también si hay estado de usuario en memoria.
  if (hash === '#recuperar-contrasena') return <ForgotPasswordForm />;
  if (hash === '#restablecer-contrasena' || hash.startsWith('#restablecer-contrasena?')) {
    const params = new URLSearchParams(hash.split('?')[1] ?? '');
    const token = params.getAll('token').length === 1 ? params.get('token') : null;
    return <ResetPasswordForm key={hash} token={token} onReset={() => {
      setUser(null);
      setDemo(false);
      setNotice('Contraseña restablecida. Inicia sesión con tu nueva contraseña.');
      // Quitar el secreto de la entrada actual del historial tras completar el cambio.
      window.history.replaceState(null, '', '#inicio-sesion');
      setHash('#inicio-sesion');
    }} />;
  }

  // Registro e inicio de sesión.
  if (!user && hash === '#registro') {
    return <RegistrationForm />;
  }

  if (!user && hash === '#inicio-sesion') {
    return <LoginForm onLogin={authenticated} notice={notice} noticeError={accountDisabled} />;
  }

  // Perfil real: el backend comprueba que exista una sesión válida.
  // No se permite consultar el perfil desde la demostración.
  if (hash === '#perfil' && !demo && !accountDisabled) {
    return privada(<ProfilePage />);
  }

  // US-008: publicar un hallazgo. El backend exige una sesión válida.
  if (hash === '#publicar-hallazgo' && !demo && !accountDisabled) {
    return privada(<PublishFindingPage />);
  }

  // US-010: gestionar los hallazgos propios.
  if (hash === '#mis-hallazgos' && !demo && !accountDisabled) {
    return privada(<MyFindingsPage />);
  }

  // US-009: buscar hallazgos.
  if (hash === '#buscar-hallazgos' && !demo && !accountDisabled) {
    return privada(<SearchFindingsPage />);
  }

  // US-013: publicar un aviso de pérdida.
  if (hash === '#publicar-aviso' && !demo && !accountDisabled) {
    return privada(<PublishLostNoticePage />);
  }

    // SCRUM-57 / US-014: consultar el feed de avisos.
  if (hash === '#feed-avisos' && !demo && !accountDisabled) {
    return privada(<FeedAvisosPage />);
  }

  if (hash === '#cerrar-avisos' && !demo && !accountDisabled) {
    return privada(<CloseNoticesPage />);
  }

  // SCRUM-60 / US-016: mis avisos de pérdida y su edición.
  if (hash === '#mis-avisos' && !demo && !accountDisabled) {
    return privada(<MyLostNoticesPage />);
  }

  // SCRUM-130 / US-019: estado de mis solicitudes de recuperación.
  if (hash === '#mis-solicitudes' && !demo && !accountDisabled) {
    return privada(<MyRequestsPage />);
  }

  if (hash === '#mis-reportes' && !demo && !accountDisabled) {
    return privada(<ReportesPage key="propios" />);
  }
  if (hash === '#moderar-reportes' && !demo && !accountDisabled) {
    return privada(<ReportesPage key="moderacion" moderacion />);
  }

  if (hash === '#revisar-solicitudes' && !demo && !accountDisabled) {
    return privada(<ReviewRequestsPage />);
  }

  // SCRUM-132 / US-023: la API comprueba permisos también al abrir esta URL directamente.
  if (hash === '#administrar-catalogos' && !demo && !accountDisabled) {
    return privada(<AdminCatalogosPage />);
  }

  // SCRUM-138 / US-024: identificación y permisos se comprueban con la sesión real.
  if (hash === '#administrar-cuentas' && !demo && !accountDisabled) {
    return privada(<AdminCuentasPage onAccountChange={setUser} />);
  }

  // SCRUM-73 / US-025: la API comprueba otra vez que quien entra es administrador.
  if (hash === '#administrar-conserjes' && !demo && !accountDisabled) {
    return privada(<AdminConserjesPage onAccountChange={setUser} />);
  }

  // SCRUM-153 / US-026: la API debe exigir sesión y rol administrador.
  if (hash === '#auditoria' && !demo && !accountDisabled) {
    return privada(<AdminAuditoriaPage onAccountChange={setUser} />);
  }

  // SCRUM-77 / US-021: el servidor limita qué historial ve cada rol.
  if (hash === '#historial-recuperacion' && !demo && !accountDisabled) {
    return privada(<HistorialPage onAccountChange={setUser} />);
  }

  // Portada pública o pantalla del usuario autenticado.
  const portada = (
    <HomePage
      conShell={!!user}
      user={user}
      demo={demo}
      onLogout={closed}
      onDemo={!user && import.meta.env.DEV ? preview : undefined}
      notice={notice}
      noticeError={accountDisabled}
    />
  );
  return user ? privada(portada) : portada;
}
