import { useEffect, useState } from 'react';
import { getReportes, revisarReporte } from './api/reportes.js';

export function ReportesPage({ moderacion = false }) {
  const [pagina, setPagina] = useState(1);
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState('');
  const [revisando, setRevisando] = useState(false);

  useEffect(() => {
    let vigente = true;
    getReportes(moderacion, pagina)
      .then(resultado => { if (vigente) setDatos(resultado); })
      .catch(fallo => { if (vigente) setError(fallo.message); });
    return () => { vigente = false; };
  }, [moderacion, pagina]);

  function cambiarPagina(destino) {
    setDatos(null);
    setError('');
    setPagina(destino);
  }

  async function revisar(id) {
    setRevisando(true);
    setError('');
    try {
      const { reporte } = await revisarReporte(id);
      setDatos(actual => ({
        ...actual,
        reportes: actual.reportes.map(item => item.id === id ? { ...item, estado: reporte.estado } : item),
      }));
    } catch (fallo) {
      setError(fallo.message);
    } finally {
      setRevisando(false);
    }
  }

  return (
    <main className="my-findings-page">
      <a href="#app">Volver a la portada</a>
      <section className="card">
        <h1>{moderacion ? 'Moderación de reportes' : 'Mis reportes'}</h1>
        {error && <p role="alert">{error}</p>}
        {!datos && !error && <p role="status">Cargando reportes…</p>}
        {datos?.reportes.length === 0 && <p>No hay reportes en esta página.</p>}
        {!!datos?.reportes.length && (
          <ul>
            {datos.reportes.map(reporte => (
              <li key={reporte.id}>
                <h2>{reporte.publicacion}</h2>
                <p>{reporte.tipo === 'hallazgo' ? 'Hallazgo' : 'Aviso de pérdida'} · {reporte.estado}</p>
                <p>Motivo: {reporte.motivo}</p>
                {reporte.comentario && <p>{reporte.comentario}</p>}
                <time dateTime={reporte.creadoEn}>{new Date(reporte.creadoEn).toLocaleString('es-ES')}</time>
                {moderacion && reporte.estado === 'Pendiente' && (
                  <p><button disabled={revisando} onClick={() => revisar(reporte.id)}>Marcar como revisado</button></p>
                )}
              </li>
            ))}
          </ul>
        )}
        {pagina > 1 && <button disabled={revisando} onClick={() => cambiarPagina(pagina - 1)}>Anterior</button>}
        {datos?.siguiente && <button disabled={revisando} onClick={() => cambiarPagina(pagina + 1)}>Siguiente</button>}
      </section>
    </main>
  );
}
