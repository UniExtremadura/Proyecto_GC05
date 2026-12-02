/** Envía por correo una decisión ya confirmada en PostgreSQL. */
export function createDecisionMail({ users, sendMail, logError }) {
  return async ({ solicitanteId, decision }) => {
    try {
      const solicitante = await users.findById(solicitanteId);
      const validada = decision.estado === 'Validada';
      const detalle = validada
        ? decision.instruccionesRecogida
        : decision.motivoRechazo;
      const lineas = [
        `Solicitud de recuperación: ${decision.id}`,
        `Resultado: ${decision.estado}`,
        `Fecha de la decisión: ${decision.decididaEn}`,
      ];
      if (detalle) {
        lineas.push(`${validada ? 'Instrucciones de recogida' : 'Motivo del rechazo'}: ${detalle}`);
      }
      await sendMail({
        email: solicitante.email,
        subject: 'Resultado de tu solicitud de recuperación',
        text: lineas.join('\n'),
      });
    } catch {
      // El aviso interno ya está guardado. Un fallo SMTP no invalida la decisión.
      logError();
    }
  };
}
