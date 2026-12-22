import type { NextFunction, Request, Response } from "express";
import { env } from "../config/env.js";

// Comprueba coincidencia exacta con FRONTEND_URL
export function isAllowedOrigin(origin: unknown): origin is string {
  return typeof origin === "string" && origin === env.FRONTEND_URL;
}

// Rechaza peticiones cuyo header Origin no coincida con el frontend
export function validateOrigin(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (isAllowedOrigin(req.get("Origin"))) {
    next();
    return;
  }

  res.status(403).json({
    success: false,
    message: "Origen no permitido.",
  });
}