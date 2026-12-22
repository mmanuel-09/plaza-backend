import type { NextFunction, Request, Response } from "express";

interface ErrorLike {
  name?: string;
  code?: string | number;
  message?: string;
  status?: number;
  statusCode?: number;
  cause?: unknown;
}

const DATABASE_UNAVAILABLE_NAMES = new Set([
  "MongooseServerSelectionError",
  "MongoServerSelectionError",
  "MongoNetworkError",
  "MongoNetworkTimeoutError",
  "MongoNotConnectedError",
  "MongoServerClosedError",
  "MongoTopologyClosedError",
  "MongoPoolClosedError",
  "MongoPoolClearedError",
  "MongoWaitQueueTimeoutError",
  "MongoOperationTimeoutError",
]);

const DATABASE_UNAVAILABLE_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOTFOUND",
  "EAI_AGAIN",
]);

const DATABASE_UNAVAILABLE_MONGO_CODES = new Set([
  6,
  7,
  89,
  91,
  9001,
  10107,
  11600,
  11602,
  13435,
  13436,
]);

// Detecta indisponibilidad de MongoDB revisando también error.cause
function isDatabaseUnavailable(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }

  const err = error as ErrorLike;

  return (
    (typeof err.name === "string" &&
      DATABASE_UNAVAILABLE_NAMES.has(err.name)) ||
    (typeof err.code === "string" &&
      DATABASE_UNAVAILABLE_CODES.has(err.code)) ||
    (typeof err.code === "number" &&
      DATABASE_UNAVAILABLE_MONGO_CODES.has(err.code)) ||
    (err.name === "MongooseError" &&
      /buffering timed out/i.test(err.message ?? "")) ||
    (Boolean(err.cause) &&
      err.cause !== error &&
      isDatabaseUnavailable(err.cause))
  );
}

// Manejador global; oculta detalles internos cuando status >= 500 en producción
export function errorHandler(
  error: unknown,
  _req: Request,
  res: Response,
  next: NextFunction
): void {
  if (res.headersSent) {
    next(error);
    return;
  }

  const err =
    typeof error === "object" && error !== null
      ? (error as ErrorLike)
      : {};

  const databaseUnavailable = isDatabaseUnavailable(error);
  const statusCode = databaseUnavailable
    ? 503
    : typeof err.status === "number" && Number.isInteger(err.status)
      ? err.status
      : typeof err.statusCode === "number" &&
          Number.isInteger(err.statusCode)
        ? err.statusCode
        : 500;

  if (statusCode >= 500) {
    if (process.env.NODE_ENV !== "production") {
      console.error("Error interno:", error);
    } else {
      console.error("Error interno:", err.name || "Error");
    }
  }

  const message = databaseUnavailable
    ? "Servicio de base de datos no disponible."
    : statusCode >= 500
      ? "Error interno del servidor."
      : err.message || "La solicitud no pudo procesarse.";

  res.status(statusCode).json({
    success: false,
    message,
  });
}