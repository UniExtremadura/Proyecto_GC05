/**
 * SCRUM-143 / US-025: controlador de asignaciones de Conserjes.
 */
export function conserjeController(service) {
  return {
    async list(req, res, next) {
      try {
        const resultado = await service.list(req.user);

        return res.status(200).json(resultado);
      } catch (error) {
        return next(error);
      }
    },

    async assign(req, res, next) {
      try {
        const resultado = await service.assign(
          req.user,
          req.params.id,
          req.body,
        );

        return res.status(200).json(resultado);
      } catch (error) {
        return next(error);
      }
    },

    async revoke(req, res, next) {
      try {
        const resultado = await service.revoke(
          req.user,
          req.params.id,
        );

        return res.status(200).json(resultado);
      } catch (error) {
        return next(error);
      }
    },
  };
}
