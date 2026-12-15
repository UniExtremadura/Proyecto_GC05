# EP-002 — Gestión y exploración de objetos perdidos

## Épica

Como persona de la comunidad universitaria o conserje, quiero publicar, explorar y gestionar objetos encontrados y entregados en una facultad, para facilitar que sus propietarios los identifiquen y puedan iniciar una solicitud formal de recuperación que será revisada por el conserje autorizado.

- **Objetivos relacionados:** G-01, G-02
- **Alcance relacionado:** S-02 — Gestión de hallazgos por Conserjería; S-03 — Búsqueda guiada de objetos perdidos (US-009)
- **Indicadores relacionados:** M-01 — Usuarios que completan el registro de un hallazgo; M-02 — Usuarios que encuentran un objeto mediante búsqueda
- **Prioridad:** Must
- **Estimación:** 34 h-p
- **Incertidumbre:** Media
- **Predecesoras:** EP-001
- **Plan inicial:** IT-02 e IT-03

## Historias de usuario

### US-008 — Publicar un hallazgo con imágenes, categoría y descripción básica del objeto

Como usuario autenticado de la UEx (también un conserje), quiero publicar un objeto encontrado con imágenes, una categoría y una ubicación geográfica, para aportar información suficiente que facilite su identificación.

- **Prioridad:** Must
- **Estimación:** 14 h-p
- **Incertidumbre:** Media
- **Predecesoras:** US-002
- **Plan inicial:** IT-02

#### Criterios de aceptación

- **US-008-AC-01:** El usuario autenticado puede iniciar una publicación de tipo hallazgo.
- **US-008-AC-02:** El usuario puede seleccionar una categoría válida y aportar descripción pública, fecha del hallazgo y, cuando proceda, punto de entrega.
- **US-008-AC-03:** El usuario puede indicar una ubicación mediante coordenadas geográficas válidas o la interfaz de localización definida por el producto.
- **US-008-AC-04:** El usuario puede adjuntar una o más imágenes en los formatos y límites de tamaño establecidos.
- **US-008-AC-05:** El usuario puede añadir rasgos identificativos privados que no se muestran en el feed público.
- **US-008-AC-06:** Al completar correctamente la publicación, el hallazgo se crea con estado Activo y queda asociado al usuario que lo publicó.
- **US-008-AC-07:** El sistema valida los campos obligatorios, la categoría, la ubicación y las imágenes antes de guardar la publicación.
- **US-008-AC-08:** Si una validación falla, el sistema informa del error y no guarda una publicación incompleta.

#### Verificación y restricciones

- Verificar la publicación con categoría, ubicación e imágenes válidas y rechazar formatos, tamaños o coordenadas inválidos.
- Verificar que la información pública y los rasgos privados se almacenan y muestran de forma separada.
- Cumplir R-03, R-04, R-05, R-08, R-09, A-03 y A-07.

#### Implementación final

- Puede publicar cualquier cuenta autenticada y activa, indicando la facultad donde entrega el objeto (decisión D-21, que sustituye a D-05). Un Conserje solo puede publicar en su facultad asignada (US-025).
- Campos obligatorios: facultad, categoría, descripción (hasta 2000 caracteres), fecha del hallazgo y coordenadas, que se introducen a mano o se toman de la ubicación del dispositivo. El punto de entrega y los rasgos privados son opcionales.
- Hay que adjuntar entre 1 y 5 imágenes JPG o PNG de hasta 5 MiB cada una.
- Se admiten como máximo 30 publicaciones cada 15 minutos desde una misma dirección IP.

### US-009 — Búsqueda de objeto perdido

Como usuario de Lost&Found UEx, quiero rellenar un formulario sencillo indicando la categoría, facultad y los detalles básicos del objeto perdido, y ver a partir de esta información objetos perdidos que coincidan con la descripción aportada.

- **Prioridad:** Must
- **Estimación:** 10 h-p
- **Incertidumbre:** Baja
- **Predecesoras:** US-008
- **Plan inicial:** IT-03

#### Criterios de aceptación

- **US-009-AC-01:** El usuario puede consultar un listado paginado de hallazgos Activos.
- **US-009-AC-02:** La respuesta permite avanzar y retroceder entre páginas sin duplicar ni perder resultados.
- **US-009-AC-03:** Cada resultado muestra como mínimo categoría, descripción pública, ubicación permitida, fecha, estado e imágenes públicas cuando existan.
- **US-009-AC-04:** El feed no muestra rasgos identificativos privados ni la dirección de correo del autor.
- **US-009-AC-05:** El sistema informa de forma comprensible cuando no hay hallazgos activos o no existe la página solicitada.

#### Verificación y restricciones

- Verificar paginación con cero, uno y varios bloques de resultados, incluidos los límites de primera y última página.
- Verificar que solo se expone información pública y que los datos ficticios son sintéticos.
- Cumplir R-03, R-05, R-08, R-09 y R-11.

#### Implementación final

- La búsqueda requiere sesión y admite filtros opcionales y combinables: texto libre, categoría, facultad y rango de fechas del hallazgo.
- Muestra 12 resultados por página por defecto, con un máximo de 50. Usa un corte fijo para que no se dupliquen ni se pierdan resultados si alguien publica mientras se pagina.
- Las coordenadas públicas se redondean a 3 decimales.
- Las fotos públicas solo se sirven para hallazgos Activos.
- Se admiten como máximo 120 búsquedas por minuto desde una misma dirección IP.

### US-010 — Gestionar un hallazgo propio

Como conserje que ha publicado un hallazgo, quiero editar sus datos, marcarlo como devuelto o retirarlo, para mantener actualizada la publicación y reflejar la situación del objeto.

- **Prioridad:** Should
- **Estimación:** 10 h-p
- **Incertidumbre:** Baja
- **Predecesoras:** US-008
- **Plan inicial:** IT-03

#### Criterios de aceptación

- **US-010-AC-01:** El autor puede consultar el detalle completo de su hallazgo, incluidas sus imágenes y rasgos identificativos privados.
- **US-010-AC-02:** El autor puede editar los datos permitidos de un hallazgo propio mientras permanezca Activo.
- **US-010-AC-03:** El sistema valida los datos modificados antes de guardarlos y conserva el autor de la publicación.
- **US-010-AC-04:** El autor puede marcar un hallazgo Activo como Devuelto cuando el objeto haya sido entregado a su propietario.
- **US-010-AC-05:** El autor puede retirar un hallazgo Activo, que pasa a estado Retirado y deja de aparecer en el feed público.
- **US-010-AC-06:** Un hallazgo Devuelto o Retirado no puede volver a publicarse como Activo mediante esta funcionalidad.
- **US-010-AC-07:** Un usuario no puede editar, marcar como Devuelto ni retirar un hallazgo de otra persona.
- **US-010-AC-08:** El sistema registra el cambio de estado con fecha, usuario y motivo cuando proceda.

#### Verificación y restricciones

- Verificar edición, transición `Activo → Devuelto`, transición `Activo → Retirado` y rechazo de operaciones por otros usuarios.
- Verificar que los hallazgos Devueltos y Retirados no aparecen en el feed público y conservan su historial.
- Cumplir R-04, R-05, R-07, R-08, R-09 y D-06.

#### Implementación final

- El autor gestiona sus hallazgos desde la pantalla «Mis hallazgos», que muestra el listado en cualquier estado, el detalle con fotos y rasgos privados, y el historial de estados.
- El motivo al devolver o retirar es opcional, con un máximo de 2000 caracteres.
- Si el autor es Conserje, solo puede editar, devolver o retirar hallazgos de su facultad asignada, y no puede trasladarlos a otra facultad (US-025).
- Cuando la devolución se debe a una solicitud validada, el Conserje la registra como entrega desde la revisión de solicitudes (US-011, decisión D-22).

## Trazabilidad de la épica

| Elemento | Referencia |
| --- | --- |
| Misión | Centralizar la publicación y exploración de objetos encontrados |
| Objetivos | G-01 — Registro y consulta de objetos; G-02 — Contacto para la recuperación |
| Alcance | S-02 — Gestión de hallazgos por Conserjería; S-03 — Búsqueda guiada de objetos perdidos |
| Indicadores | M-01 — Registro de un hallazgo; M-02 — Localización de publicaciones mediante búsqueda y filtros |
| Historias | US-008, US-009 y US-010 (US-011 se traslada a EP-004, decisión D-12) |
| Estados | Hallazgo: Activo → Devuelto o Retirado |
| Información pública | Categoría, descripción pública, ubicación permitida, fecha, imágenes públicas y estado |
| Información privada | Rasgos identificativos y datos restringidos del hallazgo |
| Restricciones | R-03, R-04, R-05, R-07, R-08, R-09 y R-11 |
| Decisiones | D-02, D-04, D-06, D-07, D-08, D-12, D-21 y D-22 |
