import type { NextFunction, Request, Response } from "express";
import { SESSION_COOKIE_NAME } from "../config/session.js";
import {
  findSessionByToken,
  verifyCsrfToken,
} from "../services/sessionService.js";

// Responde 401 uniforme cuando falta o venció la sesión
function unauthorized(res: Response): void {
  res.status(401).json({
    success: false,
    message: "Sesión ausente, inválida o vencida.",
  });
}

// Valida cookie de sesión activa y header CSRF en métodos mutables
export async function authenticateParticipant(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const sessionToken: unknown = req.cookies?.[SESSION_COOKIE_NAME];

  if (
    typeof sessionToken !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(sessionToken)
  ) {
    unauthorized(res);
    return;
  }

  try {
    const session = await findSessionByToken(sessionToken);

    if (!session?.participant) {
      unauthorized(res);
      return;
    }

    if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
      const csrfToken = req.get("X-CSRF-Token");

      if (!verifyCsrfToken(csrfToken, sessionToken)) {
        res.status(403).json({
          success: false,
          message: "Token CSRF ausente o inválido.",
        });
        return;
      }
    }

    req.participant = {
      id: session.participant._id.toString(),
      name: session.participant.name,
      username: session.participant.username,
    };

    next();
  } catch (error: unknown) {
    next(error);
  }
}