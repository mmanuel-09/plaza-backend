import type { NextFunction, Request, Response } from "express";
import {
  createParticipant,
  verifyParticipantLogin,
  listOtherParticipants,
} from "../services/participantService.js";
import {
  createSession,
  createCsrfToken,
  findSessionByToken,
  hashSessionToken,
  renewSessionActivity,
  revokeSession,
  verifyCsrfToken,
} from "../services/sessionService.js";
import {
  disconnectSocketsForSession,
  updateSocketSessionExpiry,
} from "../sockets/socketAuthentication.js";
import {
  clearSessionCookie,
  SESSION_COOKIE_NAME,
  setSessionCookie,
} from "../config/session.js";
import type {
  CreateParticipantInput,
  CreateParticipantSessionInput,
} from "../validators/participantValidator.js";

function invalidLogin(res: Response): void {
  res.status(401).json({
    success: false,
    message: "Apodo o credencial inválidos.",
  });
}

function unauthorized(res: Response): void {
  res.status(401).json({
    success: false,
    message: "Sesión ausente, inválida o vencida.",
  });
}

// Registra un participante, abre sesión y devuelve su credencial una sola vez
export async function createParticipantController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const body = req.validatedBody as CreateParticipantInput;
    const result = await createParticipant(body);
    const session = result.session;

    setSessionCookie(res, session.sessionToken, session.expiresAt);
    res.set("Cache-Control", "no-store");

    res.status(201).json({
      success: true,
      data: {
        participant: result.participant,
        credential: result.credential,
        csrfToken: session.csrfToken,
      },
    });
  } catch (error: unknown) {
    next(error);
  }
}

// Inicia sesión validando apodo y credencial privada
export async function createParticipantSessionController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const body = req.validatedBody as CreateParticipantSessionInput;
    const login = await verifyParticipantLogin(
      body.username,
      body.credential
    );

    if (!login.found) {
      res.status(404).json({
        success: false,
        message: "Participante inexistente.",
      });
      return;
    }

    if (!login.participant) {
      invalidLogin(res);
      return;
    }

    const session = await createSession(login.participant._id);

    setSessionCookie(res, session.sessionToken, session.expiresAt);
    res.set("Cache-Control", "no-store");

    res.status(200).json({
      success: true,
      data: {
        participant: {
          id: login.participant._id.toString(),
          name: login.participant.name,
          username: login.participant.username,
          createdAt: login.participant.createdAt,
        },
        csrfToken: session.csrfToken,
      },
    });
  } catch (error: unknown) {
    next(error);
  }
}

// Lista el resto de los participantes registrados
export async function getParticipantsController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const participants = await listOtherParticipants(req.participant!.id);

    res.set("Cache-Control", "no-store");

    res.status(200).json({
      success: true,
      data: {
        participants,
      },
    });
  } catch (error: unknown) {
    next(error);
  }
}

// Extiende la vigencia de la sesión HTTP y sus sockets activos
export async function renewParticipantSessionActivityController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const sessionToken: unknown = req.cookies?.[SESSION_COOKIE_NAME];

    if (typeof sessionToken !== "string") {
      unauthorized(res);
      return;
    }

    const session = await renewSessionActivity(sessionToken);

    if (!session) {
      unauthorized(res);
      return;
    }

    setSessionCookie(res, sessionToken, session.expiresAt);

    updateSocketSessionExpiry(
      hashSessionToken(sessionToken),
      session.expiresAt
    );

    res.status(200).json({
      success: true,
      data: {
        expiresAt: session.expiresAt,
      },
    });
  } catch (error: unknown) {
    next(error);
  }
}

// Reemite el token CSRF derivado de la cookie de sesión vigente
export async function recoverParticipantSessionCsrfController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const sessionToken: unknown = req.cookies?.[SESSION_COOKIE_NAME];

    if (typeof sessionToken !== "string") {
      unauthorized(res);
      return;
    }

    const csrfToken = createCsrfToken(sessionToken);

    res.set("Cache-Control", "no-store");

    res.status(200).json({
      success: true,
      data: { csrfToken },
    });
  } catch (error: unknown) {
    next(error);
  }
}

// Cierra sesión, desconecta sockets asociados y limpia la cookie
export async function revokeParticipantSessionController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const sessionToken: unknown = req.cookies?.[SESSION_COOKIE_NAME];

    if (
      typeof sessionToken === "string" &&
      /^[A-Za-z0-9_-]{43}$/.test(sessionToken)
    ) {
      const session = await findSessionByToken(sessionToken);

      if (
        session &&
        !verifyCsrfToken(
          req.get("X-CSRF-Token"),
          sessionToken
        )
      ) {
        res.status(403).json({
          success: false,
          message: "Token CSRF ausente o inválido.",
        });
        return;
      }

      await revokeSession(sessionToken);
      disconnectSocketsForSession(hashSessionToken(sessionToken));
    }

    clearSessionCookie(res);

    res.status(204).end();
  } catch (error: unknown) {
    next(error);
  }
}

// Devuelve la identidad del participante autenticado
export function getMyParticipantController(
  req: Request,
  res: Response
): void {
  res.status(200).json({
    success: true,
    data: {
      participant: req.participant,
    },
  });
}