import type { Request } from "express";
import {
  rateLimit,
  type RateLimitRequestHandler,
} from "express-rate-limit";
import { env } from "../config/env.js";

const WINDOW_MS = 15 * 60 * 1000;
const isProduction = env.NODE_ENV === "production";

const unreadSummaryPath = "/api/conversations/unread-summary";

export interface LimiterOptions {
  windowMs?: number;
  limit?: number;
}

// Excluye GET /unread-summary porque tiene limitadores propios
function isUnreadSummaryRequest(req: Request): boolean {
  const requestPath = req.originalUrl
    .split("?")[0]
    .replace(/\/+$/, "");

  return (
    req.method === "GET" &&
    requestPath === unreadSummaryPath
  );
}

// Limitador general de la API
export function createApiLimiter({
  windowMs = WINDOW_MS,
  limit = isProduction ? 100 : 1000,
}: LimiterOptions = {}): RateLimitRequestHandler {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    requestPropertyName: "apiRateLimit",
    skip: isUnreadSummaryRequest,
    message: {
      success: false,
      message: "Demasiadas solicitudes. Intentá nuevamente más tarde.",
    },
  });
}

// Limitador por IP para notificaciones (no descuenta respuestas exitosas)
export function createUnreadSummaryIpLimiter({
  windowMs = WINDOW_MS,
  limit = isProduction ? 100 : 1000,
}: LimiterOptions = {}): RateLimitRequestHandler {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    requestPropertyName: "unreadIpRateLimit",
    skipSuccessfulRequests: true,
    message: {
      success: false,
      message:
        "Demasiadas solicitudes de notificaciones desde esta IP.",
    },
  });
}

// Limitador por participante autenticado
export function createUnreadSummaryParticipantLimiter({
  windowMs = WINDOW_MS,
  limit = isProduction ? 1200 : 2000,
}: LimiterOptions = {}): RateLimitRequestHandler {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    requestPropertyName: "unreadParticipantRateLimit",

    // Usa solo la identidad validada por la sesión
    keyGenerator: (req: Request): string => {
      if (!req.participant) {
        throw new TypeError("Se requiere un participante autenticado.");
      }

      return req.participant.id;
    },

    message: {
      success: false,
      message:
        "Alcanzaste el límite de consultas de notificaciones. Intentá nuevamente más tarde.",
    },
  });
}

// Instancias activas usadas por las rutas y app.ts
export const apiLimiter = createApiLimiter();

export const unreadSummaryIpLimiter =
  createUnreadSummaryIpLimiter();

export const unreadSummaryParticipantLimiter =
  createUnreadSummaryParticipantLimiter();