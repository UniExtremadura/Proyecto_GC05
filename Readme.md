# Lost&Found UEx

### Reportar publicaciones (US-022 / SCRUM-80)

- Ejecutar `npm run db:migrate` para crear el registro de reportes.
- Para conectar el botón de SCRUM-151, usar `getMotivosReporte()` y `crearReporte({ tipo, publicacionId, motivo, comentario })` de `client/src/api/reportes.js`. Los tipos admitidos son `hallazgo` y `aviso`. El comentario admite hasta 1000 caracteres y se exige con el motivo `Otro`.
- La creación devuelve `201` con `{ reporte }`. Una publicación propia devuelve `403`, una no disponible `404` y un reporte pendiente duplicado `409`. La publicación conserva su estado.
- En la portada, «Mis reportes» muestra los reportes de la cuenta actual. «Moderar reportes» permite a Administración revisar los reportes y cambiar su estado a Revisado.

Botón de reportar (US-022 / SCRUM-151):

- Cada hallazgo de `#buscar-hallazgos` y cada aviso de `#feed-avisos` tiene el botón «Reportar». Abre un pequeño formulario dentro de la propia tarjeta, sin ocultar la publicación ni el resto de resultados (componente `client/src/ReportarPublicacion.jsx`).
- Pide un motivo predefinido (Inapropiado, Falso, Datos personales u Otro) y un comentario opcional de hasta 1000 caracteres, con contador. El comentario es obligatorio con «Otro». Valida antes de enviar y no envía dos veces.
- Con `201` muestra «Reporte enviado. Estado: Pendiente.», recuerda que la publicación sigue visible y que su autor no sabrá quién la ha reportado, y enlaza a «Ver mis reportes» (`#mis-reportes`).
- Las publicaciones públicas no indican quién es su autor, así que el botón aparece en todas. Si es propia, el servidor responde `403` y se muestra «No puedes reportar una publicación propia.». Con `409` (reporte pendiente duplicado) o `404` se muestra el mensaje del servidor; con `401` se ofrece iniciar sesión.
- Pruebas: `client/src/ReportarPublicacion.test.jsx` y los casos SCRUM-151 de `client/src/SearchFindingsPage.test.jsx` y `client/src/FeedAvisosPage.test.jsx`.

### Auditoría administrativa — US-026 / SCRUM-153

Pantalla React de solo lectura en `/#auditoria`, accesible desde «Consultar auditoría» en la sección Administración. Comprueba el perfil real antes de consultar, muestra actor, fecha (Europe/Madrid), operación, elemento y estados anterior/posterior desplegables. Incluye filtros, paginación de 20 registros, estados de carga, vacío, error y reintento. Un 401/403 retira los datos y el acceso administrativo. No hay datos de ejemplo ni simulación en producción.

**Contrato confirmado e implementado por SCRUM-154 (Raúl):** la API sigue exactamente la ruta, los parámetros, las enumeraciones y el formato de respuesta siguientes. La adaptación de la pantalla está en `client/src/api/auditoria.js`.

- `GET /api/admin/auditoria`, cookie de sesión del mismo origen, sin caché. No hay POST/PATCH/DELETE ni endpoint adicional de detalle: los estados vienen en cada registro.
- Parámetros: `pagina` (desde 1), `limite` (20); opcionales `actor` (ID exacto o parte del correo), `operacion`, `elemento` (tipo), `desde` y `hasta` (`YYYY-MM-DD`). Filtros combinados con AND, búsqueda de correo sin distinguir mayúsculas. Fechas inclusivas en Europe/Madrid: convertir en servidor al intervalo desde las 00:00 del primer día hasta, sin incluir, las 00:00 del día posterior al último (respetando horario de verano). Orden estable: fecha descendente y, en empate, ID descendente. Total calculado después de filtrar.
- Operaciones propuestas: `CREACION`, `EDICION`, `ACTIVACION`, `DESACTIVACION`, `CAMBIO_ROL`, `ASIGNACION` y `REVOCACION`. Tipos: `CUENTA`, `FACULTAD`, `CENTRO`, `CATEGORIA`, `ASIGNACION_CONSERJE`. Un cambio de facultad puede representarse como edición con ambos estados.
- Respuesta 200 (IDs como cadenas y fecha ISO 8601 con zona horaria):

```json
{
  "registros": [{
    "id": "registro-id", "fecha": "2026-12-04T12:00:00Z",
    "actor": { "id": "administrador-id", "email": "admin@example.com" },
    "operacion": "CAMBIO_ROL",
    "elemento": { "tipo": "CUENTA", "id": "cuenta-id", "nombre": "usuario@example.com" },
    "anterior": { "rol": "USUARIO" }, "posterior": { "rol": "ADMINISTRADOR" }
  }],
  "total": 1, "pagina": 1, "limite": 20
}
```

- Estados `anterior`/`posterior`: objeto administrativo plano o `null` cuando no proceda. La interfaz solo admite `email`, `rol`, `activo`, `nombre`, `facultadId`, `facultadNombre`, `centroId`, `categoriaId`, `conserjeId`, `usuarioId`, con valores simples. Nunca renderiza el JSON completo ni HTML del servidor; descarta campos ajenos. El backend debe excluir también secretos y datos privados de solicitudes/avisos **antes de responder**, no depender de este filtrado visual.
- Respuestas controladas: 400 filtros inválidos, 401 sin sesión, 403 sin rol administrador, 429 límite de consultas, 503 servicio no disponible. Mientras la ruta no exista, un 404 muestra indisponibilidad, nunca un listado vacío ficticio. Una respuesta 200 incompatible muestra error de formato.
- **Responsabilidad de SCRUM-154:** registrar las operaciones reales automáticamente, conservar su historial al desactivar elementos/cuentas, aplicar autorización en cada petición, validar filtros, consultar/paginar en la base de datos y devolver solo información administrativa. La pantalla no genera registros de auditoría ni modifica el backend de Raúl.
- Pruebas: `npm.cmd test -- --maxWorkers=2` (incluye `AdminAuditoriaPage.test.jsx` y `api/auditoria.test.jsx`), `npm.cmd run build`, `npm.cmd run test:db` y `npm.cmd run test:monolith`. Las pruebas nuevas simulan el contrato propuesto; no acreditan una conexión real hasta que SCRUM-154 esté implementada.

#### Registro de auditoría y API (US-026 / SCRUM-154)

Requiere la migración `016-auditoria-administrativa.sql` (`npm.cmd run db:migrate`). Crea la tabla `auditoria_administrativa` y los triggers que registran cada cambio en la misma transacción que lo produce. Si la operación falla, no queda ningún registro.

- **Qué se registra (AC-01/AC-02):** creación, edición, activación y desactivación de facultades, centros y categorías; cambios de rol y de estado de las cuentas; y asignación, cambio de facultad y revocación de Conserjes. Al asignar o revocar un Conserje también queda el cambio de rol de su cuenta. Cada registro guarda el actor, la fecha, la operación, el elemento (tipo, id y nombre o correo) y los estados anterior y posterior. Nunca guarda contraseñas, datos del perfil ni información de solicitudes o avisos (AC-06).
- **Actor:** los repositorios de catálogos, cuentas y asignaciones lo indican con `set_config('lostfound.actor_id', …, true)` dentro de su transacción (`fijarActor` y `transaccionAuditada` en `server/src/repositories/auditoria.js`). Los cambios sin actor administrativo (registro de usuarios, edición del propio perfil, datos sembrados o migraciones) no se auditan.
- **Solo lectura (AC-04):** no hay rutas para crear, modificar ni borrar registros, y un trigger rechaza en PostgreSQL cualquier `UPDATE`, `DELETE` o `TRUNCATE` sobre la tabla. Las cuentas no se borran, solo se desactivan, así que los registros siguen disponibles después de desactivar una cuenta o un elemento.
- **Consulta:** `GET /api/admin/auditoria` exige sesión y rol Administrador en cada petición; Usuarios y Conserjes reciben `403` (AC-05). Valida todos los parámetros (`400` ante páginas, límites (1–100), operaciones, elementos o fechas no válidos, rangos invertidos, parámetros desconocidos o repetidos). Filtra y pagina en SQL, con el total calculado después de filtrar. El filtro `actor` admite el id exacto o parte del correo, sin distinguir mayúsculas. Las fechas son días completos en hora peninsular, incluido el cambio de horario. Sin resultados devuelve `registros: []` con `total: 0` (AC-07). Límite de 120 consultas por minuto (`429`).
- Pruebas: `server/tests/auditoria-api.test.js` (API, con `npm test`) y `server/tests/auditoria.postgres.test.js` (PostgreSQL real, con `npm run test:db`). Esta última recorre el flujo completo y pasa la respuesta real por `listAuditoria` de la pantalla para comprobar que el contrato coincide.

Administrar cuentas y roles (US-024: SCRUM-140, API de Ángel; SCRUM-138, frontend):

- Iniciar sesión con una cuenta `ADMINISTRADOR` y pulsar «Gestionar cuentas y roles» en la sección Administración de la portada. URL directa: `/#administrar-cuentas`. La pantalla identifica la cuenta actual con `GET /api/profile/me` y consulta la API protegida; Usuario, Conserje y demostración no tienen acceso administrativo.
- Listado paginado de 20 cuentas con correo, rol, estado y fecha de alta. Los filtros de correo (completo o parcial), rol y estado se aplican al pulsar «Buscar cuentas». «Limpiar filtros» vuelve al listado completo. La paginación conserva los filtros y se reajusta si un cambio elimina el último resultado de la página.
- Cada cuenta muestra botones para cambiar rol o activar/desactivar, con confirmación. La cuenta propia se identifica y no puede desactivarse. El servidor protege al último administrador activo; un rechazo se muestra sin anunciar éxito ni perder la selección. Al cambiar el propio rol a Usuario se advierte de la pérdida de acceso y se retiran los controles y los enlaces administrativos al confirmarse.
- Conforme al backend publicado de SCRUM-140, los roles modificables aquí son Usuario y Administrador. Conserje se puede consultar/filtrar, pero su asignación y revocación pertenecen a US-025; la interfaz lo explica y no intenta cambiar ese rol desde esta API.
- `client/src/api/cuentas.js` usa la cookie existente: `GET /api/admin/cuentas?pagina=1&limite=20` con filtros opcionales `email`, `rol` y `activo=true|false`; respuesta `{ cuentas: [{ id, email, rol, activo, createdAt }], total, pagina, limite }`. Cambios: `PATCH /api/admin/cuentas/:id/rol` con `{ rol }` y `PATCH /api/admin/cuentas/:id/estado` con `{ activo: boolean }`.
- Los cambios se reflejan tras confirmación real del servidor y una recarga del listado. Desactivar cierra las sesiones y conserva las publicaciones/historial. 401/403 retiran los datos y controles; 400/409 presentan el motivo del rechazo. No se repiten automáticamente mutaciones ante fallos de red; actualizar el listado antes de volver a intentarlo. No se crean cuentas administrativas, migraciones ni contraseñas nuevas desde esta interfaz.
- Con la aplicación abierta y conectada, la desactivación administrativa envía un aviso privado en tiempo real (`GET /api/auth/notifications`, SSE). Las pestañas de esa cuenta vuelven a la portada con «Tu cuenta se ha desactivado», eliminan el usuario en memoria y retiran las pantallas privadas. El canal se cierra al salir; un latido cada 15 segundos revalida la cuenta para cubrir cambios externos. No se notifican otras cuentas ni se modifica el estado si falla la desactivación.
- Si una cuenta desactivada intenta iniciar sesión con su contraseña correcta, recibe 403 con código `ACCOUNT_DEACTIVATED` y el mensaje «Cuenta desactivada, póngase en contacto con su Universidad pertinente». Una contraseña incorrecta o un correo inexistente siguen recibiendo el error de credenciales, sin crear sesión.
- Pruebas nuevas de administración y desactivación: `client/src/AdminCuentasPage.test.jsx`, `client/src/api/cuentas.test.jsx`, `client/src/AccountDeactivation.test.jsx` y `server/tests/account-notifications.test.js`. Se actualizan las pruebas de inicio de sesión y API de cuentas para comprobar el mensaje de cuenta desactivada. Para limitar la carga del equipo: `npm.cmd test -- --maxWorkers=2`. Se conservan las pruebas de PostgreSQL de Ángel.

Administrar facultades, centros y categorías (US-023: SCRUM-134, API de Ángel; SCRUM-132, interfaz de Marcos):

- Con una sesión de rol `ADMINISTRADOR`, pulsar «Gestionar catálogos» en la portada o abrir `/#administrar-catalogos`. La API comprueba la sesión y los permisos también al entrar directamente; Usuarios, Conserjes y la demostración no tienen acceso a los controles.
- La pantalla conserva los colores y tarjetas del proyecto. Permite alternar entre Facultades, Centros y Categorías, consultar activos e inactivos, filtrar por estado, crear, editar y confirmar desactivaciones o reactivaciones. Los centros muestran su facultad y solo permiten seleccionar facultades activas al guardar.
- Los nombres admiten hasta 150 caracteres para facultades y centros y 100 para categorías, conforme a la API. Un duplicado, una facultad inválida o el bloqueo por conserjes se muestran sin borrar los datos escritos ni anunciar éxito. Desactivar no borra publicaciones ni referencias históricas.
- `client/src/api/catalogos.js` conecta con el contrato real de SCRUM-134: `GET /api/admin/catalogos`, `POST /api/admin/catalogos/:tipo`, `PUT /api/admin/catalogos/:tipo/:id` y `PATCH /api/admin/catalogos/:tipo/:id/estado`. `tipo` es `facultades`, `centros` o `categorias`. Alta/edición envía `{ nombre }` y, para centros, también `{ facultadId }`; el cambio de estado envía `{ activo: boolean }`. Se utiliza la cookie existente, sin enviar rol ni credenciales.
- 400/409 muestran los errores de negocio de la API; 401 pide iniciar sesión y 403 retira los controles. Se bloquean dobles envíos y cambios de sección mientras se guarda. Los fallos de red no provocan reintentos automáticos: usar «Cancelar» y «Actualizar listado» antes de repetir una operación de resultado incierto.
- Preparar el entorno con las migraciones existentes (`npm.cmd run db:migrate`) y arrancar con `npm.cmd run dev`. Esta interfaz no crea cuentas administrativas, no cambia roles y no añade migraciones ni modifica el backend de Ángel.
- Pruebas nuevas: `client/src/AdminCatalogosPage.test.jsx` (pantallas, navegación, permisos y flujos) y `client/src/api/catalogos.test.jsx` (contrato HTTP). Se incluyen automáticamente en `npm.cmd test`. Se mantienen las pruebas de API y PostgreSQL de SCRUM-134.

Monolito JavaScript: backend Express, frontend React y PostgreSQL. Implementación actual: registro local US-001 (SCRUM-83), según el diseño SCRUM-85.

La [guía del registro](docs/development/US-001-registro.md) explica instalación, configuración, estructura, contrato API y pruebas para SCRUM-84. Inicio de sesión: [US-002](docs/development/US-002-inicio-sesion.md). Perfil: [US-005](docs/development/US-005-perfil.md).

Inicio rápido con Node.js 22.12+ y Docker Desktop activo:

```powershell
npm.cmd ci
Copy-Item .env.example .env
docker compose up -d --wait db
npm.cmd run db:migrate
npm.cmd run dev
```

Si `.env` ya existe, conservarlo y revisar sus valores. Usar únicamente datos ficticios. Para ejecutar el monolito compilado: `npm.cmd run build` y `npm.cmd start`.

Pruebas: `npm.cmd test` (API y React), `npm.cmd run test:db` (PostgreSQL real independiente), `npm.cmd run test:monolith` (arranque compilado, archivos React y registro HTTP).

Publicar hallazgos (US-008: SCRUM-49, API; SCRUM-105, almacenamiento; SCRUM-103, formulario):

- Tras actualizar, ejecutar `npm.cmd run db:migrate` (migración `007-hallazgos.sql`) y, solo en desarrollo, `npm.cmd run db:seed-dev`, que carga unas facultades y categorías iniciales hasta que US-023 permita administrarlas. Es idempotente.
- Pantalla: con sesión iniciada, «Publicar un hallazgo» en la portada (`#publicar-hallazgo`).
- Cualquier cuenta autenticada y activa puede publicar y elige la facultad donde se entregará el objeto. La tabla `asignaciones_conserje` queda preparada para cuando la publicación se reserve a Conserjería (US-025).
- Hallazgo, rasgos privados y fotos se guardan en una única transacción de PostgreSQL: si algo falla, no queda nada guardado. El servidor vuelve a comprobar cuenta, facultad y categoría dentro de la transacción. Las fotos se guardan en la base de datos (BYTEA) ya verificadas y sin metadatos; nunca se usa el nombre del archivo del cliente.
- Los rasgos privados van en su propia tabla y no se devuelven en ninguna respuesta pública.
- `GET /api/hallazgos/opciones`: con sesión; devuelve `{ facultades: [{ id, nombre }], categorias: [{ id, nombre }] }` activas.
- `POST /api/hallazgos`: con sesión y origen permitido; multipart con un campo `datos` (JSON) y entre 1 y 5 archivos `imagenes`, JPG/PNG de hasta 5 MiB cada uno. JSON: `{ "facultadId": "UUID-de-facultad", "categoriaId": "UUID-de-categoria", "descripcion": "Objeto ficticio", "fechaHallazgo": "2026-01-01", "latitud": 0, "longitud": 0, "puntoEntrega": "Conserjería ficticia", "rasgosPrivados": "No publicar" }`. Los dos últimos textos son opcionales. Autor y estado los fija el servidor.
- Límites técnicos del contrato: textos de hasta 2000 caracteres, fecha existente no futura (UTC), coordenadas numéricas y hasta 16 megapíxeles por foto.
- Respuesta 201: `{ message: "Hallazgo publicado correctamente.", hallazgo: { id, estado: "Activo" } }`. Errores 400 de campos incluyen `errors`; también puede responder 401, 403, 413, 415, 429 y 500.
- Pruebas: `server/tests/hallazgos.test.js` (API), `client/src/PublishFindingPage.test.jsx` (formulario), `server/tests/hallazgos.postgres.test.js` (sesiones reales) y `server/tests/hallazgos-storage.postgres.test.js` (guardado atómico, rasgos separados y fotos sin metadatos).

Buscar hallazgos (US-009: SCRUM-107, API; SCRUM-51, pantalla):

- `GET /api/hallazgos`: con sesión. Solo hallazgos `Activo`, del más reciente al más antiguo. Parámetros opcionales: `q` (palabras de la descripción pública, hasta 100 caracteres; deben aparecer todas, sin distinguir mayúsculas), `categoriaId`, `facultadId`, `fechaDesde` y `fechaHasta` (`AAAA-MM-DD`, fecha del hallazgo, ambas incluidas), `pagina` (desde 1), `tamano` (1–50, por defecto 12) y `corte`. Un parámetro desconocido o repetido responde 400.
- Respuesta 200: `{ hallazgos: [{ id, categoria: { id, nombre }, facultad: { id, nombre }, descripcion, fechaHallazgo, ubicacion: { latitud, longitud, puntoEntrega }, estado, publicadoEn, imagenes: ["/api/hallazgos/{id}/imagenes/1"] }], paginacion: { pagina, tamano, total, totalPaginas, anterior, siguiente, corte } }`. `anterior` y `siguiente` son números de página o `null`.
- Paginación: enviar en las páginas siguientes el mismo `corte` que devolvió la primera. Así los hallazgos publicados mientras tanto no desplazan resultados (sin duplicados ni huecos). Una búsqueda nueva o un cambio de filtros se hace sin `corte`.
- Sin resultados: 200 con `hallazgos: []` y `message` («Todavía no hay hallazgos activos.» o «No hay hallazgos activos que coincidan con la búsqueda.»). Página inexistente: 404 «La página solicitada no existe.» con `errors.pagina`. Filtros no válidos: 400 con `errors` por campo. También 401, 429 y 503.
- Privacidad: nunca se devuelven rasgos privados, autor ni correo, y los rasgos no son buscables. Las coordenadas se redondean a 3 decimales (unos 100 m).
- `GET /api/hallazgos/{id}/imagenes/{1-5}`: con sesión; devuelve la foto (JPG/PNG) si el hallazgo sigue Activo, si no 404. Las URL de `imagenes` sirven directamente para `<img src>`.
- Pruebas: `server/tests/hallazgos-busqueda.test.js` (API y validación) y `server/tests/hallazgos-busqueda.postgres.test.js` (paginación con cero, uno y varios bloques, corte, filtros y estados en PostgreSQL real).

Gestionar hallazgos propios (US-010: SCRUM-114, API; SCRUM-113, pantalla):

- Tras actualizar, ejecutar `npm.cmd run db:migrate` (migración `008-historial-hallazgos.sql`).
- Pantalla: con sesión iniciada, «Mis hallazgos» en la portada (`#mis-hallazgos`). Lista los hallazgos propios en cualquier estado. El detalle muestra fotos, rasgos privados e historial. Mientras el hallazgo está Activo se puede editar, marcar como devuelto o retirar, con motivo opcional y confirmación. Un hallazgo Devuelto o Retirado no se puede volver a activar.
- `GET /api/hallazgos/mios`: con sesión; `{ hallazgos: [{ id, descripcion, fechaHallazgo, estado, categoria, facultad, publicadoEn, imagen }] }`, del más reciente al más antiguo. `imagen` es la URL de la primera foto o `null`.
- Solo para el autor (un hallazgo ajeno responde 404):
  - `GET /api/hallazgos/{id}`: detalle con rasgos privados e `imagenes: [{ id, posicion, mime }]`.
  - `GET /api/hallazgos/{id}/imagenes/{imagenId}`: foto por su UUID, en cualquier estado.
  - `GET /api/hallazgos/{id}/historial`: cambios de estado con fecha, usuario y motivo.
  - `PATCH /api/hallazgos/{id}`: JSON solo con los campos modificados. Responde 409 si el hallazgo ya no está Activo.
  - `PATCH /api/hallazgos/{id}/estado`: `{ "estado": "Devuelto" | "Retirado", "motivo": "opcional" }`.
- Las fotos públicas de la búsqueda usan la misma forma de URL con una posición del 1 al 5 (`/imagenes/1`). Con un UUID se sirve la foto privada del autor.
- Pruebas: `server/tests/gestion-hallazgos.test.js` y `server/tests/mis-hallazgos.test.js` (API), `client/src/MyFindingsPage.test.jsx` (pantalla), `server/tests/hallazgos-storage.postgres.test.js` y `server/tests/mis-hallazgos.postgres.test.js` (PostgreSQL real).

Publicar avisos de pérdida (US-013: SCRUM-109, API; SCRUM-52, formulario de Luis):

- Ejecutar `npm.cmd run db:migrate` después de actualizar: `009-avisos.sql` crea `centros`, `avisos` y `aviso_datos_privados`, sin borrar datos ni añadir ejemplos. Categorías y facultades reutilizan los catálogos de hallazgos. Si están vacíos en desarrollo, el comando existente `npm.cmd run db:seed-dev` carga datos ficticios; no se requiere un centro para publicar.
- `GET /api/avisos/opciones`, con sesión: `{ categorias: [{ id, nombre }], facultades: [{ id, nombre }], centros: [{ id, nombre, facultadId }] }`. Solo opciones activas. Para un centro se exige que su facultad también esté activa.
- `POST /api/avisos`, con sesión, origen permitido y `Content-Type: application/json`. Obligatorios: `categoriaId`, `descripcion`, `fechaPerdida` y **una facultad o un centro** (`facultadId` o `centroId`). Si se envían ambos, deben corresponderse. Al seleccionar solo un centro, el servidor obtiene su facultad. Opcionales: `centroId`, `rasgosPrivados`, `contactoEmail` y `contactoTelefono`; pueden omitirse, ser `null` o textos vacíos. Nunca enviar `autorId` ni `estado`: los fija el servidor.

```json
{
  "categoriaId": "UUID-del-catalogo",
  "facultadId": "UUID-del-catalogo",
  "descripcion": "He perdido una mochila ficticia",
  "fechaPerdida": "2026-01-15",
  "rasgosPrivados": "Detalle que no debe salir en el feed",
  "contactoEmail": "contacto@example.com",
  "contactoTelefono": "600000000"
}
```

- Límites técnicos de implementación (no horas ni requisitos nuevos del profesor): descripción y rasgos de hasta 2000 caracteres; fecha aproximada `AAAA-MM-DD`, existente y no futura según UTC; correo opcional válido de hasta 254 caracteres y teléfono opcional de 9 cifras con `+34` opcional, como el perfil. Sin fotos: esta historia publica avisos, no hallazgos.
- Respuesta 201: `{ message: "Aviso de pérdida publicado correctamente.", aviso: { id, estado: "Activo" } }`. Guarda el autor de la sesión y todo el aviso en una transacción; no crea hallazgos ni solicitudes. Los rasgos y los contactos voluntarios quedan en `aviso_datos_privados`, separados de `avisos`, y no se devuelven en esta respuesta ni se copian desde el perfil.
- Errores: 400 `{ message, errors: { nombreCampo: "Explicación" } }`, incluidos catálogos inexistentes/inactivos o centro de otra facultad; 401 sin sesión/cuenta desactivada; 403 origen no autorizado; 413 más de 32 KiB; 415 sin JSON; 429 más de 30 publicaciones por IP en 15 minutos; 503 sin almacenamiento configurado; 500 error interno sin detalles privados. No se guardan filas ante errores de validación o un fallo de la transacción.
- **Conexión para Luis**: importar `getAvisoOptions` y `publishAviso` de `client/src/api/avisos.js`. Cargar catálogos al abrir el formulario, enviar sus UUID y mostrar `error.errors[campo]` como texto. Usan la cookie de sesión existente; no se añade JWT ni almacenamiento de credenciales. Tras 201 mostrar confirmación; ante un fallo de red no repetir automáticamente el POST porque podría haberse guardado. Deshabilitar el botón mientras se envía.
- El formulario debe mostrar el aviso de US-013-AC-07: «Este aviso no inicia una solicitud de recuperación ni implica que el objeto esté bajo custodia de la Universidad». El campo de contacto es voluntario: no rellenarlo con el correo de la cuenta sin decisión del usuario.
- Pantalla (SCRUM-52): con sesión iniciada, «Publicar un aviso de pérdida» en la portada (`#publicar-aviso`). Pide categoría, descripción pública, fecha aproximada y facultad o centro (solo se ofrecen los centros de la facultad elegida); rasgos privados, correo y teléfono de contacto son opcionales y empiezan vacíos. Valida en el navegador lo mismo que el servidor, muestra los errores por campo, desactiva el botón mientras envía y muestra el aviso de US-013-AC-07.
- El feed pertenece a US-014. Al conectarlo, consultar solo los campos públicos de `avisos` y no incluir `aviso_datos_privados` ni el correo del autor.
- Pruebas: `server/tests/avisos.test.js` (API, validación y permisos), `client/src/api/avisos.test.jsx` (contrato del módulo para React), `server/tests/avisos.postgres.test.js` (persistencia real, opciones activas, selección de centro, privacidad y rollback) y `client/src/PublishLostNoticePage.test.jsx` (formulario). La de PostgreSQL ya está incluida en `npm.cmd run test:db`.

### Consultar el feed de avisos de pérdida (US-014: SCRUM-57)

- `GET /api/avisos`: consulta paginada de avisos de pérdida activos. Requiere una sesión válida.
- Parámetros opcionales:
  - `pagina`: entero positivo, por defecto 1.
  - `tamano`: entero entre 1 y 50, por defecto 12.
- Los avisos se ordenan del más reciente al más antiguo.
- La respuesta incluye `avisos` y `paginacion`.
- Cada aviso contiene id, categoría, facultad, centro (si existe), descripción pública, fecha aproximada de pérdida y estado.
- La paginación incluye `pagina`, `tamano`, `total`, `totalPaginas`, `anterior` y `siguiente`.
- No se devuelven rasgos privados, datos del autor, correo electrónico ni teléfono de contacto.
- El feed de avisos es independiente del listado de hallazgos.
- Si no existen avisos activos, responde 200 con un listado vacío y un mensaje informativo.
- Si los parámetros de paginación son incorrectos, responde 400.
- Si la página solicitada no existe, responde 404.
- Sin sesión válida, responde 401.
- Sin almacenamiento disponible, responde 503.
- Pantalla accesible desde la portada mediante «Consultar avisos de pérdida» (`#feed-avisos`).
- Pruebas:
  - `server/tests/avisos.test.js`
  - `server/tests/avisos.postgres.test.js`
  - `client/src/api/avisos.test.jsx`
  - `client/src/FeedAvisosPage.test.jsx`

### Buscar y filtrar avisos de pérdida (US-015: SCRUM-119)

- Amplía `GET /api/avisos` (US-014) con filtros opcionales, combinables entre sí y con la paginación:
  - `q`: texto de hasta 100 caracteres. Se separa en palabras (como mucho 10) y cada una debe aparecer en algún campo público del aviso: descripción, categoría, facultad o centro. No distingue mayúsculas; `%`, `_` y `\` se buscan como texto literal.
  - `categoriaId`, `facultadId` y `centroId`: UUID. Filtrar por facultad incluye los avisos de sus centros.
  - Un parámetro vacío equivale a no filtrar.
- Siempre devuelve solo avisos `Activos`. Nunca busca ni ordena por datos privados (`aviso_datos_privados`: rasgos y contacto) ni por el autor.
- Sin coincidencias: 200 con `avisos: []` y el mensaje «No hay avisos activos que coincidan con la búsqueda.». Sin filtros, se mantiene el mensaje de US-014.
- 400 con `errors[campo]` si un filtro no es un UUID, el texto supera 100 caracteres, un parámetro se repite o se envía uno desconocido. El mensaje es «Revisa los filtros de búsqueda.»; si solo falla la paginación, sigue siendo «Revisa los parámetros de paginación.».
- Cliente: `getAvisos(pagina, tamano, { q, categoriaId, facultadId, centroId })` en `client/src/api/avisos.js`; los filtros vacíos no se envían.
- Pantalla `#feed-avisos`: formulario «Buscar avisos» con texto, categoría, facultad y centro (solo los de la facultad elegida). Al buscar vuelve a la primera página; «Limpiar filtros» recupera el feed completo. Si no cargan los catálogos, se puede seguir buscando por texto. Los resultados no ofrecen ninguna acción de recuperación (US-015-AC-06).
- Pruebas: las mismas cuatro de US-014, con los casos de búsqueda marcados como SCRUM-119 / US-015.

### Editar un aviso propio (US-016: SCRUM-122, API; SCRUM-60, pantalla de Luis)

Todas las rutas exigen sesión y solo actúan sobre los avisos del usuario de la sesión. Un aviso de otra persona responde igual que uno inexistente (404), sin revelar que existe.

- `GET /api/avisos/mios`: avisos propios en cualquier estado, del más reciente al más antiguo (hasta 200). Cada uno: `{ id, descripcion, fechaPerdida, estado, categoria, facultad, centro, publicadoEn, actualizadoEn }`, con los nombres de los catálogos.
- `GET /api/avisos/:id`: `{ aviso: { id, categoriaId, facultadId, centroId, descripcion, fechaPerdida, estado, rasgosPrivados, contactoEmail, contactoTelefono, publicadoEn, actualizadoEn, editable } }`. Incluye los datos privados porque solo lo ve su autor. `editable` es `true` mientras el aviso esté `Activo`.
- `PUT /api/avisos/:id`, con origen permitido y `Content-Type: application/json`: recibe el aviso completo, con los mismos 8 campos y las mismas reglas que `POST /api/avisos`. Nunca se aceptan `id`, `autorId` ni `estado`.
  - 200: `{ message: "Aviso actualizado correctamente.", aviso: { id, estado: "Activo" } }`.
  - 400 con `errors[campo]` si algún dato no es válido o un catálogo no existe o está inactivo; 404 si no existe o es ajeno; 409 «Solo se pueden editar avisos activos.» si ya no está `Activo`.
  - Se guarda en una transacción que bloquea el aviso. Conserva el autor, el estado y la fecha de publicación, y actualiza `updated_at`. Si se vacían todos los datos privados, se borra su fila en `aviso_datos_privados`. No toca hallazgos ni solicitudes.
- **Conexión para Luis:** en `client/src/api/avisos.js`, `getMyAvisos()`, `getMyAviso(id)` y `updateAviso(id, datos)`. El `aviso` de `getMyAviso` se puede pasar tal cual a `<EditLostNoticeForm aviso={...} />`, y su `onSubmit` puede ser `datos => updateAviso(id, datos)`. Si `editable` es `false`, no mostrar el formulario.
- Sin migraciones nuevas.
- Pruebas: `server/tests/avisos.test.js`, `server/tests/avisos.postgres.test.js` y `client/src/api/avisos.test.jsx`, en los bloques SCRUM-122 / US-016.

Recuperación de contraseña (SCRUM-43, API; SCRUM-94, pantallas React):

- Arrancar el buzón local con `docker compose up -d mail` y abrir `http://localhost:8025`. Solo captura correos de pruebas; no los entrega por Internet.
- Conservar el `.env` existente y añadir `SMTP_TEST_PORT=1025` y `RECOVERY_APP_ORIGIN=http://localhost:5173` (usar `http://localhost:3000` para el monolito compilado). Ejecutar `npm.cmd run db:migrate` para preparar las tablas sin borrar los datos.
- `POST /api/auth/forgot-password`, JSON `{ "email": "persona@example.com" }`: devuelve la misma confirmación para cuentas elegibles, inexistentes, inactivas y solicitudes limitadas por correo. El enlace aparece solo en el buzón de pruebas. Si SMTP falla se registra un error genérico y se conserva la misma confirmación; no se garantiza la entrega.
- `POST /api/auth/reset-password`, JSON `{ "token": "token-del-correo", "password": "Nueva1234", "confirmPassword": "Nueva1234" }`: cambia la contraseña, consume el enlace y elimina las sesiones de la cuenta en una sola transacción. No inicia sesión automáticamente.
- Desde el inicio de sesión, pulsar «He olvidado mi contraseña», solicitar el enlace y abrirlo en Mailpit. El enlace `/#restablecer-contrasena?token=...` abre el formulario de nueva contraseña. Tras completar el cambio se elimina el token de la URL y se vuelve al inicio de sesión, sin autenticar automáticamente.
- Al abrirlo se comprueba su vigencia con `POST /api/auth/validate-reset-token`, JSON `{ "token": "token-del-correo" }`. Si ha caducado, se ha sustituido o se ha usado, se muestra «Enlace expirado o no válido» sin mostrar el formulario. Esta consulta no consume el enlace; al guardar la contraseña se vuelve a validar dentro de la transacción.
- La prueba `server/tests/recovery.postgres.test.js` verifica el servidor con PostgreSQL y un buzón SMTP efímero, sin necesitar Docker ni enviar mensajes reales. Las pruebas de `client/src/RecoveryForms.test.jsx` verifican las pantallas y el contrato HTTP.

### Servicio de correo reutilizable (US-020 / SCRUM-137)

- Servicio compartido: `server/src/services/mail.js`.
- Reutiliza Nodemailer y el servidor SMTP local Mailpit.
- Utiliza `SMTP_TEST_PORT` (1025 por defecto) y se conecta exclusivamente a `127.0.0.1`.
- Arrancar el buzón con `docker compose up -d mail` y consultar los mensajes en `http://localhost:8025`.
- No envía correos reales a Internet. Configuración exclusiva de pruebas locales.

Ejemplo de uso desde el servidor para SCRUM-70:

```javascript
import { createMailer } from './services/mail.js';

const sendMail = createMailer({
  port: process.env.SMTP_TEST_PORT ?? 1025,
});

await sendMail({
  email: 'usuario@example.com',
  subject: 'Resultado de solicitud',
  text: 'Tu solicitud ha sido validada.',
});
```

- Adaptar la ruta de importación a la ubicación del módulo consumidor.
- El destinatario debe obtenerse de la cuenta solicitante, no de datos arbitrarios de la petición.
- El servicio propaga los errores SMTP al consumidor y no garantiza la lectura del mensaje.
- La generación, persistencia y control de duplicados de las notificaciones corresponden a SCRUM-70.
- No incluir información justificativa privada ni datos de otros usuarios.
- La recuperación de contraseñas reutiliza este mismo servicio.
- Pruebas: `server/tests/mail.test.js` y `server/tests/recovery-mail.test.js`.

### Crear solicitudes de recuperación (US-018 / SCRUM-64)

Aplica la migración `011-solicitudes-recuperacion.sql` con `npm.cmd run db:migrate`.
El formulario de SCRUM-127 puede enviar `POST /api/hallazgos/:id/solicitudes` con
la cookie de sesión y un JSON `{ "justificacion": "..." }`. Se requiere una
cuenta de Usuario y una justificación de entre 1 y 2000 caracteres. La API
responde con `201` y `{ solicitud: { id, hallazgoId, estado, creadaEn } }`.
El estado inicial es `Pendiente`. Un hallazgo inexistente devuelve `404`.
Un hallazgo inactivo o una solicitud pendiente duplicada devuelve `409`.
La justificación queda almacenada de forma privada y no se incluye en la
respuesta ni en el listado público de hallazgos.

Formulario de solicitud (US-018 / SCRUM-127):

- En `#buscar-hallazgos`, cada resultado `Activo` tiene el botón «Solicitar recuperación». Abre el formulario encima de los resultados, que siguen visibles.
- El formulario identifica el hallazgo (descripción, categoría, facultad y fecha) y pide la «Justificación de propiedad»: obligatoria, de hasta 2000 caracteres, con contador. Explica que solo la verán el usuario y el Conserje de la facultad del hallazgo, y que enviar la solicitud no reserva el objeto ni lo retira del listado.
- Valida antes de enviar y no envía dos veces. Con 201 muestra «Solicitud enviada. Estado: Pendiente.»; con 400 muestra el error junto al campo; con 409 muestra el motivo que da el servidor (hallazgo ya no activo o solicitud pendiente duplicada); con 401 ofrece iniciar sesión.
- Módulo HTTP: `createSolicitud(hallazgoId, justificacion)` en `client/src/api/solicitudes.js`. Solo envía la justificación; nunca el solicitante ni el estado.
- Pruebas: `client/src/api/solicitudes.test.jsx`, `client/src/RecoveryRequestForm.test.jsx` y los casos SCRUM-127 de `client/src/SearchFindingsPage.test.jsx`.

### Consultar el estado de mis solicitudes (US-019 / SCRUM-130)

Requiere la migración `012-decisiones-solicitudes.sql` de SCRUM-131 (`npm.cmd run db:migrate`).

- Pantalla `#mis-solicitudes`, enlazada desde el inicio («Mis solicitudes de recuperación») y desde la confirmación del formulario de US-018 («Ver mis solicitudes»).
- Lista las solicitudes propias (`GET /api/solicitudes/mias`) con el hallazgo, su categoría, facultad y fecha, la fecha de envío y el estado (Pendiente, Validada o Rechazada).
- «Ver detalle» carga `GET /api/solicitudes/:id` y muestra también la justificación propia. Si está Validada muestra las instrucciones de recogida; si está Rechazada, el motivo del rechazo. Una solicitud Pendiente no muestra ninguna decisión.
- Es de solo lectura: no hay controles para cambiar el estado ni la decisión. Sin solicitudes enlaza a la búsqueda de hallazgos; con 404 indica que la solicitud no existe o no es propia; con 401 ofrece iniciar sesión.
- Módulo HTTP: `getMisSolicitudes()` y `getMiSolicitud(id)` en `client/src/api/solicitudes.js`.
- Pruebas: `client/src/MyRequestsPage.test.jsx` y los casos SCRUM-130 de `client/src/api/solicitudes.test.jsx`.

### Revisar y validar solicitudes de recuperación (US-011 / SCRUM-145, API)

Requiere la migración `013-revision-solicitudes.sql` (`npm.cmd run db:migrate`). Añade la trazabilidad de decisiones (`solicitud_decisiones`), los avisos al Usuario (`notificaciones`) y la fecha de decisión de cada solicitud.

Solo puede usarla una cuenta Conserje con una facultad activa asignada (tabla `asignaciones_conserje`). Usuarios y Administradores reciben `403`, igual que un Conserje sin facultad. Una solicitud de otra facultad responde `404`, como si no existiera. Las peticiones que modifican datos exigen el mismo origen y JSON.

- `GET /api/conserjeria/solicitudes`: solicitudes `Pendiente` de hallazgos de la facultad asignada, de la más antigua a la más reciente. Incluye la justificación, el nombre del solicitante y los datos del hallazgo. Con `?estado=Validada` lista las validadas cuyo hallazgo sigue `Activo` (pendientes de entrega).
- `GET /api/conserjeria/solicitudes/:id`: detalle de una solicitud de la facultad. Incluye además los rasgos privados del hallazgo para compararlos con la justificación. Estos datos nunca aparecen en vistas públicas.
- `POST /api/conserjeria/solicitudes/:id/validacion`, JSON `{ "instruccionesRecogida": "..." }`: `Pendiente` → `Validada`. El hallazgo tiene que seguir `Activo` y no puede haber otra solicitud validada para él.
- `POST /api/conserjeria/solicitudes/:id/rechazo`, JSON `{ "motivo": "..." }`: `Pendiente` → `Rechazada`. El motivo es obligatorio.
- `POST /api/conserjeria/solicitudes/:id/entrega` (sin cuerpo): registra que el objeto se ha entregado a la persona con la solicitud validada. El hallazgo pasa a `Devuelto` y queda en su historial. Las demás solicitudes `Pendiente` de ese hallazgo se rechazan con un motivo explicativo.
- Panel de Conserjería (SCRUM-76): en la portada, pulsar «Revisar solicitudes de recuperación» (`/#revisar-solicitudes`). Permite consultar las pendientes de la facultad asignada, comparar la justificación y los rasgos privados en el detalle, y validar con instrucciones de recogida o rechazar con motivo.
- Los textos deben tener entre 1 y 2000 caracteres y solo se admite el campo indicado; si no, la API responde `400` sin modificar nada. Una solicitud que ya no está `Pendiente` responde `409`: no hay una segunda decisión ni se vuelve a `Pendiente`, tampoco con peticiones simultáneas.
- Cada decisión se guarda en una sola transacción. Incluye el estado de la solicitud, la traza (solicitud, conserje, fecha, estado anterior, estado nuevo y motivo) y un aviso en `notificaciones` para el Usuario, con el resultado y el motivo o las instrucciones de recogida. Revisar no modifica los datos del Usuario ni los rasgos privados del hallazgo. El Usuario ve el resultado en `#mis-solicitudes` (US-019).
- Pruebas: `server/tests/revision-solicitudes.test.js` (API, con `npm test`) y `server/tests/revision-solicitudes.postgres.test.js` (PostgreSQL real, con `npm run test:db`).


### Consultar el historial de recuperación (US-021 / SCRUM-149, API)

Implementación del registro y consulta del historial de recuperación
de solicitudes, respetando los permisos del Usuario, Conserje y
Administrador autorizado.

#### Base de datos

Requiere la migración `014-historial-recuperacion.sql`:

`npm.cmd run db:migrate`

La migración añade dos tablas:

- `solicitud_consultas`: registra cada consulta autorizada, identificando
  la solicitud, el actor, su rol en ese momento, la fecha y el estado
  observado.
- `solicitud_entregas`: registra la entrega vinculada inequívocamente
  a una solicitud de recuperación. Solo admite una entrega por solicitud
  y la transición del hallazgo de Activo a Devuelto.

Las creaciones se recuperan de `solicitudes_recuperacion` y las
decisiones de `solicitud_decisiones`, sin duplicar registros existentes.

Las consultas y entregas se registran dentro de sus correspondientes
transacciones. Si falla la persistencia, se revierte la operación.

#### Endpoints y permisos

| Método y ruta | Ámbito autorizado |
|---|---|
| `GET /api/solicitudes/historial` | Solicitudes correspondientes al ámbito del actor |
| `GET /api/solicitudes/:id/historial` | Usuario: solicitudes propias |
| `GET /api/conserjeria/solicitudes/:id/historial` | Conserje: solicitudes de su facultad activa asignada |
| `GET /api/admin/solicitudes/:id/historial` | Administrador: historial de todas las facultades |

Todas las rutas requieren una sesión válida y una cuenta activa.

El servidor obtiene el rol y la facultad desde PostgreSQL y comprueba
los permisos dentro de la transacción. No utiliza datos de autorización
proporcionados por el cliente.

La reasignación de facultades, la revocación de roles y la desactivación
de cuentas modifican los permisos de acceso sin eliminar los registros
históricos existentes.

Las rutas devuelven la cabecera `Cache-Control: no-store`.

#### Listado y paginación

`GET /api/solicitudes/historial?limit=20&offset=0`

Parámetros opcionales:

- `limit`: entero entre 1 y 200 (200 por defecto).
- `offset`: entero no negativo (0 por defecto).

Respuesta HTTP 200:

```json
{
  "solicitudes": [
    {
      "id": "uuid-solicitud",
      "hallazgoId": "uuid-hallazgo",
      "hallazgoDescripcion": "Mochila de prueba",
      "facultad": "Facultad A",
      "estado": "Validada",
      "hallazgoEstado": "Devuelto",
      "creadaEn": "2026-12-05T10:00:00Z",
      "decididaEn": "2026-12-05T11:00:00Z"
    }
  ]
}
```

Las solicitudes se ordenan de la más reciente a la más antigua,
utilizando su identificador como criterio adicional de ordenación.

Sin resultados se devuelve `{ "solicitudes": [] }`.

Cada solicitud incluida en la respuesta genera un registro de consulta.
La paginación no incluye un contador total.

#### Contrato del detalle para SCRUM-77

Respuesta HTTP 200:

```json
{
  "solicitudId": "uuid-solicitud",
  "historial": [
    {
      "id": "uuid-evento",
      "fecha": "2026-12-05T11:30:00.000Z",
      "accion": "ENTREGA",
      "actor": {
        "rol": "CONSERJE",
        "correo": null
      },
      "entidad": "HALLAZGO",
      "estadoAnterior": "Activo",
      "estadoNuevo": "Devuelto",
      "motivo": "Entregado por Conserjería tras validar la solicitud de recuperación."
    }
  ]
}
```

Tipos de eventos:

| Acción | Entidad | Estado anterior | Estado nuevo |
|---|---|---|---|
| CREACION | SOLICITUD | null | Pendiente |
| CONSULTA | SOLICITUD | Estado observado | Estado observado |
| DECISION | SOLICITUD | Pendiente | Validada o Rechazada |
| ENTREGA | HALLAZGO | Activo | Devuelto |

El historial se devuelve en orden cronológico ascendente.

El campo `motivo` puede ser null cuando no corresponde.

La entrega modifica el estado del hallazgo, no el estado de la
solicitud validada. Las demás solicitudes pendientes del mismo
hallazgo conservan su propio evento de rechazo.

#### Registro, privacidad y seguridad

- Se registran las consultas autorizadas de US-019, US-011 y US-021,
  tanto de listado como de detalle.
- Consultar el detalle del historial registra un nuevo evento CONSULTA,
  incluido en la respuesta.
- Las consultas rechazadas o sin resultados no generan registros.
- El historial no permite editar, eliminar ni reabrir solicitudes.
- Usuario y Conserje únicamente reciben su propio correo electrónico.
  El correo de otros actores se devuelve como null.
- El Administrador puede consultar los correos de los actores.
- Se conserva el rol que tenía el actor cuando realizó la acción,
  aunque posteriormente cambie de rol.
- El correo mostrado corresponde al correo actual de la cuenta.
- No se incluyen campos de justificación de propiedad, rasgos privados,
  contraseñas ni identificadores internos de los actores.
- El detalle bloquea primero el hallazgo y después la solicitud,
  siguiendo el orden utilizado en las decisiones de US-011.
- Las consultas nuevas utilizan `clock_timestamp()` para registrar
  el instante de inserción del evento.

#### Respuestas de error

- 400: parámetros de paginación no válidos.
- 401: sesión inexistente o cuenta desactivada durante la sesión.
- 403: rol incorrecto o Conserje sin facultad activa asignada.
- 404: identificador inválido, solicitud inexistente o fuera del ámbito.
- 503: almacenamiento no disponible.
- 500: error interno sin exposición de detalles de PostgreSQL.

No existen operaciones POST, PUT, PATCH ni DELETE para modificar
el historial.

#### Limitaciones técnicas

- No se reconstruyen consultas anteriores a la migración 014 ni
  entregas antiguas que no quedaron vinculadas inequívocamente
  a una solicitud.
- Las creaciones y decisiones previamente almacenadas permanecen
  disponibles.
- El listado utiliza paginación por desplazamiento, por lo que
  nuevas solicitudes entre páginas pueden desplazar resultados.
- El detalle devuelve todos los eventos de la solicitud.
- El orden temporal refleja las fechas registradas; no constituye
  una garantía de orden causal absoluto entre transacciones
  concurrentes.
- La protección frente a modificaciones del historial se aplica
  mediante la API y las restricciones de integridad existentes;
  no constituye un sistema de auditoría inmutable frente a un
  administrador directo de PostgreSQL.

#### Pruebas automatizadas

- `server/tests/historial-api.test.js`: 41 pruebas HTTP.
- `server/tests/historial.postgres.test.js`: 28 subpruebas y una
  prueba contenedora con PostgreSQL real.
- Ambas suites están incorporadas a los comandos generales
  `npm test` y `npm run test:db`, respectivamente.

Se comprueban los criterios US-021-AC-01 a AC-07, la paginación,
la privacidad, los cambios de permisos, las consultas simultáneas,
la prevención de entregas duplicadas y la reversión de transacciones
ante fallos de persistencia.

Primera validación global de SCRUM-149:

- `npm test`: 1041 pruebas superadas en 48 archivos.
- `npm run test:db`: 166 pruebas superadas.
- `npm run test:monolith`: 1 prueba superada.
- Total: 1208 pruebas superadas y 0 fallos.
- Incremento respecto a IT-05: 70 pruebas contabilizadas.

Tras los ajustes posteriores de bloqueos y precisión temporal,
las 56 pruebas de PostgreSQL de historial, revisión y consulta
de solicitudes propias se superaron sin fallos.


### Asignar Conserjes a facultades (US-025 / SCRUM-143)

API administrativa para conceder y revocar el rol Conserje,
consultar las asignaciones y modificar la facultad asignada.

No requiere migraciones nuevas. Reutiliza la tabla
`asignaciones_conserje` de `007-hallazgos.sql`.

#### Contrato de la API

Todas las rutas requieren una sesión activa con rol ADMINISTRADOR.
Las operaciones de escritura requieren un origen permitido.

- `GET /api/admin/conserjes`: devuelve 200 con
  `{ conserjes: [{ id, email, rol, activo, facultad }] }`.
  La facultad contiene `{ id, nombre }` o null si existe
  una inconsistencia previa en los datos.
- `PUT /api/admin/cuentas/:id/asignacion`: recibe exclusivamente
  el JSON `{ "facultadId": "UUID-de-facultad" }`.
  Concede el rol CONSERJE o modifica su facultad.
  Devuelve 200 con `{ id, email, rol, activo, facultad }`.
- `DELETE /api/admin/cuentas/:id/asignacion`: revoca el rol Conserje
  y elimina su asignación. Devuelve 200 con
  `{ id, email, rol: "USUARIO", activo, facultad: null }`.

La cuenta y la facultad deben estar activas para realizar una
asignación. No se permite convertir directamente un Administrador
en Conserje. Cada Conserje tiene una única facultad asignada.

Las operaciones son atómicas y utilizan bloqueos transaccionales,
incluido el bloqueo consultivo compartido con US-024.

#### Errores HTTP

- 400: identificadores o datos JSON no válidos.
- 401: sesión inexistente o cuenta de sesión desactivada.
- 403: rol, origen o ámbito territorial no autorizado.
- 404: cuenta o facultad inexistente.
- 409: cuenta o facultad inactiva, o cambio de rol incompatible.
- 413: cuerpo de la petición demasiado grande.
- 415: formato distinto de JSON en la asignación.
- 503: almacenamiento no disponible.
- 500: error interno sin detalles privados.

#### Permisos territoriales de hallazgos

- GET /api/hallazgos/opciones ofrece al Conserje únicamente
  su facultad activa asignada.
- POST /api/hallazgos devuelve 403 fuera de su facultad.
- PATCH /api/hallazgos/:id impide editar hallazgos propios de
  otra facultad o trasladarlos fuera de su ámbito territorial.
- PATCH /api/hallazgos/:id/estado impide retirar o devolver
  hallazgos propios de otra facultad.
- Se mantienen las restricciones anteriores de autoría y estado.
- Los permisos se revalidan dentro de las transacciones.
- Una reasignación tiene efecto sin iniciar otra sesión.
- Usuarios y Administradores mantienen su comportamiento anterior.
- Un Conserje sin asignación activa carece de permisos territoriales.
- Reasignar o revocar conserva hallazgos, solicitudes e historial.

La coherencia entre el rol y la asignación se garantiza mediante
las operaciones del servidor, sin introducir una nueva restricción
de base de datos contra modificaciones directas inconsistentes.

#### Integración con la revisión de solicitudes (AC-06)

El módulo `server/src/security/facultades.js` proporciona:

- `getAmbitoCuenta(client, userId, { lock })`: obtiene el rol
  vigente y la facultad activa asignada.
- `puedeGestionarFacultad(ambito, facultadId)`: comprueba
  los permisos territoriales de gestión de hallazgos.
- `puedeRevisarFacultad(ambito, facultadId)`: autoriza
  exclusivamente al Conserje de la facultad correspondiente.
- `puedeRevisarSolicitud(client, userId, solicitudId, { lock })`:
  comprueba la facultad del hallazgo asociado a la solicitud.

Para listar solicitudes, obtener el ámbito del Conserje y restringir
la consulta SQL mediante hallazgos.facultad_id. No utilizar una
facultad enviada por el cliente como fuente de autorización.

Para consultar una solicitud concreta, comprobar su pertenencia
a la facultad asignada antes de devolver información privada.

Para validar o rechazar una solicitud, ejecutar el siguiente
control dentro de la misma transacción que registra la decisión:

    const permitido = await puedeRevisarSolicitud(
      client,
      userId,
      solicitudId,
      { lock: true },
    );

Si permitido es false, cancelar la operación sin modificar datos.
Los registros implicados se bloquean durante la comprobación.

Pendiente de integración: las rutas de listado, detalle y decisión
de solicitudes deben incorporar estos controles. SCRUM-143 proporciona
y prueba el mecanismo de autorización, pero no implementa esas rutas.

#### Pruebas automatizadas

- `server/tests/conserjes-api.test.js`: 31 pruebas de API.
- `server/tests/conserjes.postgres.test.js`: 25 subpruebas y una
  prueba principal con PostgreSQL real.

Ejecución individual:

    npx vitest run server/tests/conserjes-api.test.js
    node --env-file=.env --test server/tests/conserjes.postgres.test.js

Ambos archivos están incluidos en los comandos generales del proyecto.

Validación global de SCRUM-143:

- npm test: 876 pruebas superadas en 39 archivos.
- npm run test:db: 122 pruebas superadas.
- Total: 998 pruebas superadas y 0 fallos.
- Nuevas pruebas contabilizadas de US-025: 57.
