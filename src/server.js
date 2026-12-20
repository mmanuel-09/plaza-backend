import { createServer } from "node:http";
import { Server } from "socket.io";

import app from "./app.js";
import { env } from "./config/env.js";
import {
  connectDatabase,
  disconnectDatabase,
} from "./config/database.js";
import { isAllowedOrigin } from "./middlewares/validateOrigin.js";
import { configureSocketAuthentication } from "./sockets/socketAuthentication.js";

const httpServer = createServer(app);

const io = new Server(httpServer, {
  cors: {
    origin: env.FRONTEND_URL,
    credentials: true,
    methods: ["GET", "POST"],
  },
  allowRequest: (request, callback) => {
    callback(null, isAllowedOrigin(request.headers.origin));
  },
  pingTimeout: 20000,
  pingInterval: 25000,
});

configureSocketAuthentication(io);
app.set("io", io);

let isShuttingDown = false;

async function startServer() {
  try {
    await connectDatabase();

    httpServer.listen(env.PORT, "0.0.0.0", () => {
      console.log(`Plaza API escuchando en el puerto ${env.PORT}.`);
      console.log("Socket.IO preparado para conexiones.");
    });
  } catch (error) {
    console.error("No se pudo iniciar Plaza:", error?.name || "Error");

    try {
      await disconnectDatabase();
    } catch (disconnectError) {
      console.error(
        "Error al cerrar MongoDB:",
        disconnectError?.name || "Error"
      );
    }

    process.exitCode = 1;
  }
}

async function shutdown(signal) {
  if (isShuttingDown) return;

  isShuttingDown = true;
  console.log(`\nRecibida señal ${signal}. Cerrando Plaza...`);

  try {
    await new Promise((resolve, reject) => {
      io.close((error) => {
        if (error) reject(error);
        else resolve();
      });
    });

    await disconnectDatabase();

    console.log("Plaza se cerró correctamente.");
    process.exitCode = 0;
  } catch (error) {
    console.error("Error durante el cierre:", error?.name || "Error");
    process.exitCode = 1;
  }
}

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));

httpServer.on("error", (error) => {
  console.error("Error del servidor HTTP:", error?.code || error?.name || "Error");
  process.exitCode = 1;
});

await startServer();
