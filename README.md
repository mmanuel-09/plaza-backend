# Plaza Backend

API REST y servidor de comunicación en tiempo real para **Plaza**, una red social experimental desarrollada con Node.js, Express y MongoDB.

El backend se desarrolla en un repositorio independiente del frontend. Es responsable de gestionar la identidad de los participantes, sus sesiones y la autenticación de las conexiones en tiempo real.

## Tecnologías

- **Node.js:** entorno de ejecución.
- **Express 5:** servidor HTTP y API REST.
- **MongoDB:** base de datos.
- **Mongoose:** modelado y acceso a MongoDB.
- **Zod:** validación de datos y variables de entorno.
- **Socket.IO:** comunicación en tiempo real.
- **Helmet:** protección de encabezados HTTP.
- **CORS:** control de acceso entre frontend y backend.
- **dotenv:** gestión de variables de entorno.
- **express-rate-limit:** limitación de solicitudes.

## Arquitectura

El proyecto utiliza una arquitectura modular, organizada por responsabilidades.

```text
plaza-backend/
│
├── src/
│   ├── config/
│   │   ├── database.js
│   │   ├── env.js
│   │   └── session.js
│   │
│   ├── controllers/
│   │   └── participantController.js
│   │
│   ├── middlewares/
│   │   ├── authenticateParticipant.js
│   │   ├── errorHandler.js
│   │   ├── notFound.js
│   │   ├── validateOrigin.js
│   │   └── validateRequest.js
│   │
│   ├── models/
│   │   ├── Participant.js
│   │   └── Session.js
│   │
│   ├── routes/
│   │   └── participantRoutes.js
│   │
│   ├── services/
│   │   ├── participantService.js
│   │   └── sessionService.js
│   │
│   ├── sockets/
│   │   └── socketAuthentication.js
│   │
│   ├── utils/
│   │
│   ├── validators/
│   │   └── participantValidator.js
│   │
│   ├── app.js
│   └── server.js
│
├── tests/
│   ├── sessionPersistence.test.js
│   ├── sessionSecurity.test.js
│   └── socketAuthentication.test.js
│
├── .env.example
├── .gitignore
├── package.json
├── package-lock.json
└── README.md
```

### Responsabilidades de las capas

| Carpeta | Responsabilidad |
|---|---|
| `config/` | Configuración del entorno, base de datos y sesiones. |
| `controllers/` | Recepción de solicitudes HTTP y construcción de respuestas. |
| `middlewares/` | Autenticación, validaciones y manejo de errores. |
| `models/` | Esquemas y modelos de MongoDB mediante Mongoose. |
| `routes/` | Definición de las rutas de la API. |
| `services/` | Lógica de negocio y gestión de sesiones. |
| `sockets/` | Autenticación y control de conexiones Socket.IO. |
| `validators/` | Validación de datos mediante Zod. |
| `tests/` | Pruebas automatizadas. |

## Identificación de participantes

Plaza no utiliza un sistema tradicional de registro con correo electrónico y contraseña.

El ingreso se realiza mediante:

- Nombre del participante.
- Apodo único (`username`).

Durante el registro, el backend:

1. Valida los datos recibidos.
2. Comprueba que el apodo no esté registrado.
3. Genera un identificador único.
4. Genera una credencial privada aleatoria.
5. Almacena un hash SHA-256 de la credencial, no su valor original.
6. Crea la sesión del participante.
7. Entrega la credencial una sola vez al frontend.
8. Establece una cookie de sesión protegida.

Para iniciar sesión posteriormente se utiliza el apodo y la credencial privada.

La credencial permite recuperar la identidad desde otro dispositivo. Debe conservarse de forma segura, ya que el backend no almacena su valor original.

## Gestión de sesiones

Las sesiones se administran en MongoDB mediante el modelo `Session`.

Cada sesión está vinculada a un participante y contiene información como:

- Hash del token de sesión.
- Fecha de última actividad (`lastActivityAt`).
- Fecha de vencimiento (`expiresAt`).
- Marcas de tiempo de creación y actualización.

### Política de expiración por inactividad

Plaza utiliza una expiración deslizante de una hora.

| Situación | Comportamiento |
|---|---|
| El participante ingresa a Plaza. | Se inicia su sesión. |
| Escribe una publicación. | La sesión permanece activa. |
| Escribe mensajes. | La sesión permanece activa. |
| Navega, hace clic o interactúa. | Se renueva el tiempo de actividad. |
| Permanece una hora sin actividad. | La sesión vence automáticamente. |
| Cierra el navegador sin cerrar sesión. | La sesión no se revoca; vence una hora después de su última actividad. |
| Presiona «Cerrar sesión». | La sesión se revoca inmediatamente. |

La conexión abierta de Socket.IO por sí sola no cuenta como actividad.

La renovación se realiza mediante solicitudes explícitas al backend. No se utiliza un heartbeat para mantener activa una sesión sin interacción del participante.

### Cookie de sesión

La sesión se identifica mediante una cookie con las siguientes características:

- `HttpOnly`: no permite acceder al token desde JavaScript del navegador.
- `Secure`: se activa en producción.
- `SameSite`: configuración diferenciada para desarrollo y producción.
- `Path=/`: disponible para las rutas correspondientes del backend.
- Expiración alineada con la duración de la sesión.

El cierre voluntario revoca la sesión almacenada y elimina la cookie.

## Seguridad

El backend incorpora diferentes mecanismos de protección:

### Autenticación

- Identificación mediante credencial privada.
- Sesiones persistidas en MongoDB.
- Tokens almacenados mediante hashes.
- Verificación de la sesión en las solicitudes protegidas.
- Validación de vencimiento e inactividad.

### Protección CSRF

- Token CSRF derivado mediante HMAC-SHA256.
- Secreto independiente configurado mediante `CSRF_SECRET`.
- Validación del token en operaciones que modifican información.
- Validación del origen de las solicitudes.
- Respuestas de configuración CSRF sin caché.

### Otras medidas

- Validación del origen mediante `FRONTEND_URL`.
- CORS con credenciales.
- Helmet para encabezados HTTP.
- Límite de tamaño del cuerpo JSON.
- Limitación de solicitudes mediante `express-rate-limit`.
- Validación de datos con Zod.
- Manejo centralizado de errores.
- Respuestas genéricas ante errores internos y de conexión con MongoDB.

## API REST

Las rutas de participantes se encuentran bajo `/api/participants`.

| Método | Endpoint | Función |
|---|---|---|
| POST | `/api/participants` | Registrar un participante e iniciar su sesión. |
| POST | `/api/participants/sessions` | Iniciar sesión con apodo y credencial. |
| GET | `/api/participants/me` | Consultar el participante autenticado. |
| POST | `/api/participants/sessions/activity` | Renovar la actividad de la sesión. |
| GET | `/api/participants/sessions/csrf` | Recuperar el token CSRF de la sesión activa. |
| DELETE | `/api/participants/sessions` | Cerrar sesión y revocar la sesión actual. |
| GET | `/api/health` | Comprobar el estado del servidor. |

Las operaciones protegidas requieren una sesión válida. Las operaciones que modifican información también están sujetas a los controles de origen y CSRF correspondientes.

## Comunicación con Socket.IO

El servidor inicializa Socket.IO junto con el servidor HTTP.

Actualmente incorpora:

- Autenticación de conexiones mediante la cookie de sesión.
- Validación del origen de la conexión.
- Identificación del participante desde la base de datos.
- Verificación de la sesión durante los eventos.
- Control de vencimiento de sesiones.
- Desconexión de conexiones cuando una sesión vence o se revoca.
- Actualización del vencimiento de las conexiones cuando se renueva la actividad HTTP.

La conexión Socket.IO no renueva por sí misma la sesión.

**Nota de arquitectura:** el seguimiento de conexiones y la desconexión inmediata se administran dentro del proceso del servidor. Si en el futuro se utilizan varias instancias del backend, será necesario incorporar un mecanismo compartido, como Redis y un adaptador de Socket.IO.

La mensajería, las publicaciones y la presencia de participantes todavía no están implementadas en este backend.

## Configuración del entorno

Crear un archivo `.env` en la raíz del proyecto.

Utilizar `.env.example` como plantilla.

Variables necesarias:

```env
NODE_ENV=development
PORT=4000
MONGODB_URI=
CSRF_SECRET=
FRONTEND_URL=http://localhost:5173
```

### Descripción de las variables

| Variable | Descripción |
|---|---|
| `NODE_ENV` | Entorno de ejecución: development, test o production. |
| `PORT` | Puerto del servidor. |
| `MONGODB_URI` | Cadena de conexión a MongoDB. |
| `CSRF_SECRET` | Secreto independiente de al menos 32 caracteres. |
| `FRONTEND_URL` | Origen autorizado del frontend, sin rutas ni parámetros. |

`MONGODB_URI` debe contener la cadena de conexión correspondiente a la instancia utilizada. En el entorno de desarrollo actual se utiliza MongoDB Atlas.

Las transacciones de MongoDB requieren una implementación compatible con replica sets, como MongoDB Atlas.

El valor de `FRONTEND_URL` debe coincidir exactamente con el origen real del frontend. El ejemplo utiliza el puerto habitual de desarrollo de Vite; si el frontend utiliza otro puerto, debe actualizarse.

### Seguridad de las variables

- No publicar el archivo `.env`.
- No compartir credenciales ni secretos.
- No incluir secretos reales en `.env.example`.
- Configurar las variables de producción directamente en el proveedor de hosting.

## Instalación

Clonar el repositorio:

```bash
git clone https://github.com/mmanuel-09/plaza-backend.git
```

Ingresar a la carpeta:

```bash
cd plaza-backend
```

Instalar dependencias:

```bash
npm install
```

Crear el archivo de configuración local:

```powershell
Copy-Item .env.example .env
```

Completar las variables necesarias antes de iniciar el servidor.

## Ejecución

### Desarrollo

```bash
npm run dev
```

Utiliza `node --watch` para reiniciar el servidor cuando se modifican los archivos.

### Producción

```bash
npm start
```

### Pruebas

```bash
npm test
```

### Auditoría de dependencias

```bash
npm audit
```

## Endpoint de salud

Para comprobar el funcionamiento del servidor:

```http
GET /api/health
```

Dirección local:

```text
http://localhost:4000/api/health
```

La respuesta informa si la API está funcionando correctamente.

## Pruebas automatizadas

El proyecto cuenta con pruebas para verificar:

- Persistencia de sesiones.
- Expiración por inactividad.
- Renovación de sesiones.
- Protección CSRF y validación de origen.
- Cierre y revocación de sesiones.
- Autenticación de conexiones Socket.IO.
- Desconexión de sockets cuando una sesión vence o se revoca.
- Comportamiento de las sesiones ante errores y escenarios de seguridad.

En la última ejecución registrada se aprobaron las 17 pruebas automatizadas.

La última auditoría de dependencias registrada no informó vulnerabilidades.

Estos resultados corresponden a las ejecuciones realizadas durante el desarrollo y deben volver a comprobarse después de futuros cambios.

## Frontend

El frontend de Plaza se desarrolla en un repositorio independiente.

Repositorio local de trabajo: `plaza-red-social`.

La integración se realizará mediante:

- API REST para las operaciones HTTP.
- Cookies de sesión para identificar al participante.
- Credenciales con CORS para las solicitudes entre frontend y backend.
- Socket.IO para futuras funcionalidades en tiempo real.

La integración completa todavía debe realizarse y probarse.

## Funcionalidades pendientes

El backend todavía no implementa:

- Creación y consulta de publicaciones.
- Edición y eliminación de publicaciones.
- Creación de conversaciones.
- Envío y recepción de mensajes privados.
- Historial de mensajes.
- Contadores de mensajes no leídos.
- Notificaciones en tiempo real.
- Presencia de participantes conectados.
- Moderación y bloqueo de participantes.
- Reporte de contenido.

Estas funcionalidades se desarrollarán en etapas posteriores.

## Estado del proyecto

**Plaza Backend se encuentra en etapa de desarrollo.**

La infraestructura inicial, la conexión con MongoDB, la identificación de participantes, la gestión segura de sesiones, la autenticación de Socket.IO y las pruebas de seguridad ya están implementadas.

El siguiente paso es completar la auditoría final, integrar el frontend y continuar con los módulos funcionales de la red social.

---

**Repositorio:** [Plaza Backend](https://github.com/mmanuel-09/plaza-backend)