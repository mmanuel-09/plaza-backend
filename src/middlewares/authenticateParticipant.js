import { SESSION_COOKIE_NAME } from "../config/session.js";
import {
  findSessionByToken,
  verifyCsrfToken,
} from "../services/sessionService.js";

function unauthorized(res) {
  return res.status(401).json({
    success: false,
    message: "Sesión ausente, inválida o vencida.",
  });
}

export async function authenticateParticipant(req, res, next) {
  const sessionToken = req.cookies?.[SESSION_COOKIE_NAME];

  if (
    typeof sessionToken !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(sessionToken)
  ) {
    return unauthorized(res);
  }

  try {
    const session = await findSessionByToken(sessionToken);

    if (!session?.participant) {
      return unauthorized(res);
    }

    if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
      const csrfToken = req.get("X-CSRF-Token");

      if (!verifyCsrfToken(csrfToken, sessionToken)) {
        return res.status(403).json({
          success: false,
          message: "Token CSRF ausente o inválido.",
        });
      }
    }

    req.participant = {
      id: session.participant._id.toString(),
      name: session.participant.name,
      username: session.participant.username,
    };

    next();
  } catch (error) {
    next(error);
  }
}
