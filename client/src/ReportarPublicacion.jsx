import { useEffect, useId, useRef, useState } from 'react';
import { COMENTARIO_REPORTE_MAX, MOTIVOS_REPORTE, crearReporte } from './api/reportes.js';

/**
 * SCRUM-151 / US-022: botón y diálogo para reportar un hallazgo o un aviso de pérdida.
 * El servidor (SCRUM-80) impide reportar publicaciones propias (AC-02) y duplicar un reporte
 * pendiente (AC-05). Reportar no oculta ni cambia la publicación (AC-07) y el autor no sabe
 * quién la ha reportado (AC-08).
 */
export function ReportarPublicacion({ tipo, publicacionId, descripcion }) {
  const id = useId();
  const [abierto, setAbierto] = useState(false);
  const [motivo, setMotivo] = useState('');
  const [comentario, setComentario] = useState('');
  const [errores, setErrores] = useState({});
  const [error, setError] = useState('');
  const [login, setLogin] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [enviado, setEnviado] = useState(false);
  const ocupado = useRef(false);
  const titulo = useRef(null);
  const aviso = useRef(null);

  useEffect(() => { if (abierto) titulo.current?.focus(); }, [abierto]);
  useEffect(() => { if (error || enviado) aviso.current?.focus(); }, [error, enviado]);

  const nombre = tipo === 'hallazgo' ? 'hallazgo' : 'aviso de pérdida';

  function cerrar() {
    setAbierto(false);
    setMotivo('');
    setComentario('');
    setErrores({});
    setError('');
    setLogin(false);
  }

  async function enviar(event) {
    event.preventDefault();
    if (ocupado.current) return;
    setError('');
    setLogin(false);

    // US-022-AC-03/AC-04: motivo obligatorio; comentario obligatorio con «Otro» y con límite.
    const texto = comentario.trim();
    const nuevos = {};
    if (!MOTIVOS_REPORTE.includes(motivo)) nuevos.motivo = 'Selecciona un motivo.';
    if (motivo === 'Otro' && !texto) nuevos.comentario = 'Explica el motivo del reporte.';
    if (comentario.length > COMENTARIO_REPORTE_MAX) {
      nuevos.comentario = `No puede superar los ${COMENTARIO_REPORTE_MAX} caracteres.`;
    }
    setErrores(nuevos);
    if (Object.keys(nuevos).length) {
      setError('Revisa los datos del reporte.');
      return;
    }

    ocupado.current = true;
    setEnviando(true);
    try {
      await crearReporte({ tipo, publicacionId, motivo, ...(texto ? { comentario: texto } : {}) });
      setEnviado(true);
    } catch (err) {
      setError(err.message || 'No se ha podido enviar el reporte.');
      setLogin(err.status === 401);
    } finally {
      ocupado.current = false;
      setEnviando(false);
    }
  }

  if (enviado) {
    return (
      <div ref={aviso} tabIndex="-1" role="status" className="reporte-enviado">
        <p className="success">Reporte enviado. Estado: <strong>Pendiente</strong>.</p>
        <p className="help">
          La publicación sigue visible mientras la Administración lo revisa. Su autor no sabrá quién la ha reportado.
        </p>
        <a href="#mis-reportes">Ver mis reportes</a>
      </div>
    );
  }

  if (!abierto) {
    return (
      <button
        type="button"
        className="reportar"
        onClick={() => setAbierto(true)}
        aria-label={`Reportar el ${nombre}: ${descripcion}`}
        aria-expanded="false"
      >
        Reportar
      </button>
    );
  }

  const describedBy = [`${id}-comentario-ayuda`, `${id}-comentario-cuenta`,
    errores.comentario && `${id}-comentario-error`].filter(Boolean).join(' ');

  return (
    <form className="reporte-form" onSubmit={enviar} aria-busy={enviando} noValidate
      aria-labelledby={`${id}-titulo`}>
      <h3 id={`${id}-titulo`} ref={titulo} tabIndex="-1">Reportar este {nombre}</h3>

      <label htmlFor={`${id}-motivo`}>Motivo</label>
      <select
        id={`${id}-motivo`}
        value={motivo}
        onChange={event => setMotivo(event.target.value)}
        disabled={enviando}
        aria-required="true"
        aria-invalid={errores.motivo ? 'true' : undefined}
        aria-describedby={errores.motivo ? `${id}-motivo-error` : undefined}
      >
        <option value="">Selecciona un motivo</option>
        {MOTIVOS_REPORTE.map(opcion => <option key={opcion} value={opcion}>{opcion}</option>)}
      </select>
      {errores.motivo && <p id={`${id}-motivo-error`} className="error">{errores.motivo}</p>}

      <label htmlFor={`${id}-comentario`}>
        Comentario {motivo === 'Otro' ? '(obligatorio)' : '(opcional)'}
      </label>
      <textarea
        id={`${id}-comentario`}
        rows={3}
        value={comentario}
        onChange={event => setComentario(event.target.value)}
        disabled={enviando}
        aria-required={motivo === 'Otro' ? 'true' : undefined}
        aria-invalid={errores.comentario ? 'true' : undefined}
        aria-describedby={describedBy}
      />
      <p id={`${id}-comentario-ayuda`} className="help">
        Reportar no oculta la publicación. Su autor no verá quién la ha reportado.
      </p>
      <p id={`${id}-comentario-cuenta`} className="help">
        {comentario.length} / {COMENTARIO_REPORTE_MAX} caracteres
      </p>
      {errores.comentario && <p id={`${id}-comentario-error`} className="error">{errores.comentario}</p>}

      <div className="hero-actions">
        <button type="submit" disabled={enviando}>{enviando ? 'Enviando…' : 'Enviar reporte'}</button>
        <button type="button" onClick={cerrar} disabled={enviando}>Cancelar</button>
      </div>

      {error && (
        <p ref={aviso} tabIndex="-1" className="error" role="alert">
          {error}{login && <> <a href="#inicio-sesion">Iniciar sesión</a></>}
        </p>
      )}
    </form>
  );
}
