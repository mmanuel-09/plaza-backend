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

function isDatabaseUnavailable(error) {
  return (
    DATABASE_UNAVAILABLE_NAMES.has(error?.name) ||
    DATABASE_UNAVAILABLE_CODES.has(error?.code) ||
    DATABASE_UNAVAILABLE_MONGO_CODES.has(error?.code) ||
    (error?.name === "MongooseError" &&
      /buffering timed out/i.test(error.message || "")) ||
    (error?.cause && error.cause !== error &&
      isDatabaseUnavailable(error.cause))
  );
}

export function errorHandler(error, req, res, next) {
  if (res.headersSent) {
    return next(error);
  }

  const databaseUnavailable = isDatabaseUnavailable(error);
  const statusCode = databaseUnavailable
    ? 503
    : Number.isInteger(error.status)
      ? error.status
      : Number.isInteger(error.statusCode)
        ? error.statusCode
        : 500;

  if (statusCode >= 500) {
    if (process.env.NODE_ENV !== "production") {
      console.error("Error interno:", error);
    } else {
      console.error("Error interno:", error?.name || "Error");
    }
  }

  const message =
    databaseUnavailable
      ? "Servicio de base de datos no disponible."
      : statusCode >= 500
        ? "Error interno del servidor."
        : error.message || "La solicitud no pudo procesarse.";

  return res.status(statusCode).json({
    success: false,
    message,
  });
}