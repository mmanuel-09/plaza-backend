import type { NextFunction, Request, Response } from "express";

interface HttpError extends Error {
  status: number;
}

// Convierte rutas inexistentes en error 404 para errorHandler
export function notFoundHandler(
  req: Request,
  _res: Response,
  next: NextFunction
): void {
  const error = new Error(
    `Ruta no encontrada: ${req.method} ${req.originalUrl}`
  ) as HttpError;

  error.status = 404;
  next(error);
}