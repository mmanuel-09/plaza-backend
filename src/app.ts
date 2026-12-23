import express, { type Express, type Request, type Response } from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";

import { env } from "./config/env.js";
import { apiLimiter } from "./middlewares/rateLimiters.js";
import { notFoundHandler } from "./middlewares/notFound.js";
import { errorHandler } from "./middlewares/errorHandler.js";

import participantRoutes from "./routes/participantRoutes.js";
import postRoutes from "./routes/postRoutes.js";
import conversationRoutes from "./routes/conversationRoutes.js";
import messageRoutes from "./routes/messageRoutes.js";

const app: Express = express();

app.disable("x-powered-by");

// Confía en un proxy inverso en producción (Render)
app.set(
  "trust proxy",
  env.NODE_ENV === "production" ? 1 : false
);

app.use(helmet());

app.use(
  cors({
    origin: env.FRONTEND_URL,
    credentials: true,
    methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-CSRF-Token"],
  })
);

app.use(express.json({ limit: "10kb" }));
app.use(cookieParser());

// Limitador general de la API (unread-summary usa limitadores propios)
app.use("/api", apiLimiter);

// Health check para monitoreo en Render
app.get("/api/health", (_req: Request, res: Response): void => {
  res.status(200).json({
    success: true,
    message: "Plaza API funcionando correctamente.",
    timestamp: new Date().toISOString(),
  });
});

app.use("/api/participants", participantRoutes);
app.use("/api/posts", postRoutes);
app.use("/api/conversations", conversationRoutes);
app.use("/api/messages", messageRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

export default app;