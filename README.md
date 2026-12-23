# Plaza Backend

API REST y servidor de comunicación en tiempo real para **Plaza**, una red social experimental desarrollada con Node.js, Express 5, TypeScript y MongoDB.

El backend vive en un repositorio independiente del frontend y se encarga de la identidad de los participantes, la gestión de sesiones, las publicaciones, las conversaciones privadas, el resumen de no leídos y la autenticación de las conexiones en tiempo real.

## Tecnologías

- **Node.js 24** (`type: module`)
- **TypeScript** en modo estricto (`dist/` como salida compilada)
- **Express 5**: servidor HTTP y API REST
- **MongoDB** con **Mongoose 9**: persistencia y transacciones
- **Socket.IO**: comunicación en tiempo real autenticada
- **Zod**: validación estricta de datos de entrada, parámetros y variables de entorno
- **Helmet**, **CORS**, **cookie-parser** y **express-rate-limit**: seguridad HTTP y control de tráfico
- **dotenv**: carga de configuración local

## Arquitectura

El proyecto sigue una arquitectura modular por capas:

```text
plaza-backend/
├── src/
│   ├── config/          # Configuración de entorno, base de datos y cookies de sesión
│   ├── controllers/     # Manejo de solicitudes y respuestas HTTP
│   ├── middlewares/     # Autenticación, origen, validación Zod, rate limit y errores
│   ├── models/          # Esquemas Mongoose (Participant, Session, Post, Conversation, Message)
│   ├── routes/          # Definición de rutas REST
│   ├── services/        # Lógica de negocio y transacciones en MongoDB
│   ├── sockets/         # Autenticación y ciclo de vida de conexiones Socket.IO
│   ├── types/           # Extensiones de tipos de Express
│   ├── validators/      # Esquemas Zod e inferencia de tipos
│   ├── app.ts           # Configuración de la aplicación Express
│   └── server.ts        # Servidor HTTP, Socket.IO y cierre ordenado
├── scripts/
│   └── message-concurrency-check.js
├── tests/               # Pruebas automatizadas ejecutadas sobre dist/
├── dist/                # Salida JavaScript compilada (no versionada)
├── tsconfig.json
├── package.json
└── .env.example

Identidad y sesiones
Plaza no utiliza correo electrónico ni contraseña tradicional. El acceso funciona mediante:

Registro: nombre visible y apodo único (username). El backend genera una credencial privada aleatoria, persiste únicamente su hash y la entrega una sola vez al cliente.

Inicio de sesión: apodo y credencial privada.

Sesiones: persistidas en MongoDB (Session) con expiración deslizante de 1 hora por inactividad.

Cookie de sesión: HttpOnly, Secure en producción, SameSite diferenciado según entorno y Path=/.

Renovación y cierre: la actividad se renueva de forma explícita desde el frontend (una conexión Socket.IO abierta no mantiene viva la sesión por sí sola). Al cerrar sesión se revoca el registro en base de datos, se desconectan los sockets asociados y se limpia la cookie.

Seguridad
Autenticación por sesión en todas las rutas protegidas y en el handshake/eventos de Socket.IO.

Protección CSRF ligada a la sesión activa (CSRF_SECRET), validada en operaciones que modifican datos.

Validación estricta de origen (FRONTEND_URL) y CORS con credenciales.

Rate limiting general en /api y limitadores específicos por IP y por participante en /api/conversations/unread-summary.

Validación con Zod para cuerpos, parámetros y paginación.

Helmet para encabezados de seguridad y límite estricto en el tamaño del cuerpo JSON.

Manejo centralizado de errores con respuestas genéricas ante fallos internos o indisponibilidad de la base de datos.

Endpoints principales
Salud
Método	Endpoint	Descripción
GET	/api/health	Estado del servidor.
Participantes (/api/participants)
Método	Endpoint	Descripción
POST	/api/participants	Registrar un participante e iniciar sesión.
POST	/api/participants/sessions	Iniciar sesión con apodo y credencial.
GET	/api/participants/me	Obtener el participante autenticado.
GET	/api/participants	Listar otros participantes registrados.
POST	/api/participants/sessions/activity	Renovar la actividad de la sesión y sus sockets.
GET	/api/participants/sessions/csrf	Recuperar el token CSRF de la sesión activa.
DELETE	/api/participants/sessions	Cerrar y revocar la sesión actual.
Publicaciones (/api/posts)
Método	Endpoint	Descripción
GET	/api/posts	Listar publicaciones paginadas por cursor.
POST	/api/posts	Crear una publicación.
PATCH	/api/posts/:id	Editar una publicación propia.
DELETE	/api/posts/:id	Eliminar una publicación propia.
Conversaciones y mensajes (/api/conversations, /api/messages)
Método	Endpoint	Descripción
GET	/api/conversations	Listar conversaciones del participante autenticado.
GET	/api/conversations/unread-summary	Obtener resumen de mensajes entrantes no leídos.
POST	/api/conversations	Crear o recuperar una conversación.
GET	/api/conversations/:id	Obtener una conversación específica.
PATCH	/api/conversations/:id/read	Marcar una conversación como leída.
GET	/api/conversations/:id/messages	Listar mensajes de una conversación.
POST	/api/conversations/:id/messages	Enviar un mensaje privado.
DELETE	/api/messages/:id	Eliminar un mensaje propio.
Las rutas protegidas requieren una sesión activa; las operaciones de escritura (POST, PATCH, DELETE) exigen además validación de origen y token CSRF.

Socket.IO
El servidor inicializa Socket.IO junto al servidor HTTP con:

Validación del origen antes del handshake.

Lectura de la cookie de sesión y verificación contra MongoDB.

Revalidación de sesión en cada evento entrante.

Desconexión automática al vencer o revocarse la sesión.

Sincronización del vencimiento cuando se renueva la actividad HTTP.

El seguimiento de sockets activos vive en memoria del proceso. Si el backend se escala horizontalmente a múltiples instancias, se requerirá un adaptador compartido (por ejemplo, Redis).

Variables de entorno
Copiá .env.example como .env y completá los valores localmente (nunca subas .env ni secretos reales al repositorio):

Fragmento de código
NODE_ENV=development
PORT=4000
MONGODB_URI=
CSRF_SECRET=
FRONTEND_URL=http://localhost:5173
Variable	Descripción
NODE_ENV	development, test o production.
PORT	Puerto HTTP del servidor.
MONGODB_URI	Cadena de conexión a MongoDB (requiere replica set para transacciones).
CSRF_SECRET	Secreto independiente de al menos 32 caracteres.
FRONTEND_URL	Origen exacto autorizado del frontend.
Instalación y comandos
Bash
git clone [https://github.com/mmanuel-09/plaza-backend.git](https://github.com/mmanuel-09/plaza-backend.git)
cd plaza-backend
npm install
En PowerShell, creá el archivo local de entorno:

PowerShell
Copy-Item .env.example .env
Comandos disponibles:

Bash
npm run lint     # Verificación de tipos con TypeScript (tsc --noEmit)
npm run build    # Compila src/ hacia dist/
npm run dev      # Compila y ejecuta dist/server.js en modo watch
npm start        # Inicia el servidor compilado en producción (node dist/server.js)
npm test         # Ejecuta la suite automatizada (node --test sobre dist/)
Pruebas automatizadas
Las pruebas (tests/*.test.js) importan los módulos compilados en dist/, por lo que se debe ejecutar npm run build antes de npm test. Cubren:

Persistencia, renovación y expiración de sesiones.

Protección CSRF, validación de origen y manejo de errores.

Autenticación y ciclo de vida de conexiones Socket.IO.

Limitadores de tráfico (rateLimiters).

Módulo de publicaciones, lectura de conversaciones, resumen de no leídos y borrado transaccional de mensajes.

Despliegue
Para proveedores como Render:

Build Command: npm ci && npm run build

Start Command: npm start

Configurá las variables de entorno directamente en el panel del proveedor.

Licencia
ISC