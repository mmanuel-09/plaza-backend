import { rateLimit } from "express-rate-limit";
import { env } from "../config/env.js";

const WINDOW_MS = 15 * 60 * 1000;
const isProduction = env.NODE_ENV === "production";

const unreadSummaryPath = "/api/conversations/unread-summary";

function isUnreadSummaryRequest(req) {
  const requestPath = req.originalUrl
    .split("?")[0]
    .replace(/\/+$/, "");

  return (
    req.method === "GET" &&
    requestPath === unreadSummaryPath
  );
}

// Crea el limitador general de la API.
export function createApiLimiter({
  windowMs = WINDOW_MS,
  limit = isProduction ? 100 : 1000,
} = {}) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    requestPropertyName: "apiRateLimit",

    // Las notificaciones tienen sus propios limitadores.
    skip: isUnreadSummaryRequest,

    message: {
      success: false,
      message: "Demasiadas solicitudes. Intentá nuevamente más tarde.",
    },
  });
}

// Crea el limitador por IP para el resumen de notificaciones.
export function createUnreadSummaryIpLimiter({
  windowMs = WINDOW_MS,
  limit = isProduction ? 100 : 1000,
} = {}) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    requestPropertyName: "unreadIpRateLimit",

    // Las respuestas exitosas no consumen el límite.
    skipSuccessfulRequests: true,

    message: {
      success: false,
      message: "Demasiadas solicitudes de notificaciones desde esta IP.",
    },
  });
}

// Crea el limitador por participante autenticado.
export function createUnreadSummaryParticipantLimiter({
  windowMs = WINDOW_MS,
  limit = isProduction ? 1200 : 2000,
} = {}) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    requestPropertyName: "unreadParticipantRateLimit",

    // La identidad proviene exclusivamente de la sesión autenticada.
    keyGenerator: (req) => req.participant.id,

    message: {
      success: false,
      message:
        "Alcanzaste el límite de consultas de notificaciones. Intentá nuevamente más tarde.",
    },
  });
}

// Instancias utilizadas realmente por Plaza.
export const apiLimiter = createApiLimiter();

export const unreadSummaryIpLimiter =
  createUnreadSummaryIpLimiter();

export const unreadSummaryParticipantLimiter =
  createUnreadSummaryParticipantLimiter();