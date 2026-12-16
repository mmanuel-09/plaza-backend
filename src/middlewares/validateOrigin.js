import { env } from "../config/env.js";

export function isAllowedOrigin(origin) {
  return typeof origin === "string" && origin === env.FRONTEND_URL;
}

export function validateOrigin(req, res, next) {
  if (isAllowedOrigin(req.get("Origin"))) {
    return next();
  }

  return res.status(403).json({
    success: false,
    message: "Origen no permitido.",
  });
}
