import { createServer, type IncomingMessage } from "node:http";
import { Server } from "socket.io";

import app from "./app.js";
import { env } from "./config/env.js";
import {
  connectDatabase,
  disconnectDatabase,
} from "./config/database.js";
import { isAllowedOrigin } from "./middlewares/validateOrigin.js";
import { configureSocketAuthentication } from "./sockets/socketAuthentication.js";

interface ErrorWithMeta {
  name?: string;
  code?: string;
}

const httpServer = createServer(app);

const io = new Server(httpServer, {
  cors: {
    origin: env.FRONTEND_URL,
    credentials: true,
    methods: ["GET", "POST"],
  },
  // Valida el origen antes de completar el handshake WebSocket
  allowRequest: (
    request: IncomingMessage,
    callback: (err: string | null | undefined, success: boolean) => void
  ): void => {
    callback(null, isAllowedOrigin(request.headers.origin));
  },
  pingTimeout: 20000,
  pingInterval: 25000,
});

configureSocketAuthentication(io);
app.set("io", io);

let isShuttingDown = false;

// Extrae name/code sin depender de any en los catch
function getErrorLabel(error: unknown, includeCode = false): string {
  if (typeof error !== "object" || error === null) {
    return "Error";
  }

  const err = error as ErrorWithMeta;
  if (includeCode && typeof err.code === "string" && err.code) {
    return err.code;
  }

  return typeof err.name === "string" && err.name ? err.name : "Error";
}

// Conecta MongoDB y abre el servidor HTTP en 0.0.0.0 para Render
async function startServer(): Promise<void> {
  try {
    await connectDatabase();

    httpServer.listen(env.PORT, "0.0.0.0", () => {
      console.log(`Plaza API escuchando en el puerto ${env.PORT}.`);
      console.log("Socket.IO preparado para conexiones.");
    });
  } catch (error: unknown) {
    console.error("No se pudo iniciar Plaza:", getErrorLabel(error));

    try {
      await disconnectDatabase();
    } catch (disconnectError: unknown) {
      console.error(
        "Error al cerrar MongoDB:",
        getErrorLabel(disconnectError)
      );
    }

    process.exitCode = 1;
  }
}

// Cierre ordenado de Socket.IO y MongoDB ante SIGINT/SIGTERM
async function shutdown(signal: NodeJS.Signals): Promise<void> {
  if (isShuttingDown) return;

  isShuttingDown = true;
  console.log(`\nRecibida señal ${signal}. Cerrando Plaza...`);

  try {
    await new Promise<void>((resolve, reject) => {
      io.close((error?: Error) => {
        if (error) reject(error);
        else resolve();
      });
    });

    await disconnectDatabase();

    console.log("Plaza se cerró correctamente.");
    process.exitCode = 0;
  } catch (error: unknown) {
    console.error("Error durante el cierre:", getErrorLabel(error));
    process.exitCode = 1;
  }
}

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));

httpServer.on("error", (error: unknown) => {
  console.error("Error del servidor HTTP:", getErrorLabel(error, true));
  process.exitCode = 1;
});

await startServer();