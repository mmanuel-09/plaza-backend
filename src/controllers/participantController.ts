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

export async function createParticipantController(req, res, next) {
  try {
    const result = await createParticipant(req.validatedBody);
    const session = result.session;

    setSessionCookie(res, session.sessionToken, session.expiresAt);
    res.set("Cache-Control", "no-store");

    return res.status(201).json({
      success: true,
      data: {
        participant: result.participant,
        credential: result.credential,
        csrfToken: session.csrfToken,
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function createParticipantSessionController(req, res, next) {
  try {
    const login = await verifyParticipantLogin(
      req.validatedBody.username,
      req.validatedBody.credential
    );

    if (!login.found) {
      return res.status(404).json({
        success: false,
        message: "Participante inexistente.",
      });
    }

    if (!login.participant) {
      return invalidLogin(res);
    }

    const session = await createSession(login.participant._id);

    setSessionCookie(res, session.sessionToken, session.expiresAt);
    res.set("Cache-Control", "no-store");

    return res.status(200).json({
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
  } catch (error) {
    next(error);
  }
}

export async function getParticipantsController(req, res, next) {
  try {
    const participants = await listOtherParticipants(req.participant.id);

    res.set("Cache-Control", "no-store");

    return res.status(200).json({
      success: true,
      data: {
        participants,
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function renewParticipantSessionActivityController(req, res, next) {
  try {
    const sessionToken = req.cookies?.[SESSION_COOKIE_NAME];
    const session = await renewSessionActivity(sessionToken);

    if (!session) {
      return unauthorized(res);
    }

    setSessionCookie(res, sessionToken, session.expiresAt);

    updateSocketSessionExpiry(
      hashSessionToken(sessionToken),
      session.expiresAt
    );

    return res.status(200).json({
      success: true,
      data: {
        expiresAt: session.expiresAt,
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function recoverParticipantSessionCsrfController(req, res, next) {
  try {
    const sessionToken = req.cookies?.[SESSION_COOKIE_NAME];
    const csrfToken = createCsrfToken(sessionToken);

    res.set("Cache-Control", "no-store");

    return res.status(200).json({
      success: true,
      data: { csrfToken },
    });
  } catch (error) {
    next(error);
  }
}

export async function revokeParticipantSessionController(req, res, next) {
  try {
    const sessionToken = req.cookies?.[SESSION_COOKIE_NAME];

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
        return res.status(403).json({
          success: false,
          message: "Token CSRF ausente o inválido.",
        });
      }

      await revokeSession(sessionToken);
      disconnectSocketsForSession(hashSessionToken(sessionToken));
    }

    clearSessionCookie(res);

    return res.status(204).end();
  } catch (error) {
    next(error);
  }
}

export function getMyParticipantController(req, res) {
  return res.status(200).json({
    success: true,
    data: {
      participant: req.participant,
    },
  });
}

function invalidLogin(res) {
  return res.status(401).json({
    success: false,
    message: "Apodo o credencial inválidos.",
  });
}

function unauthorized(res) {
  return res.status(401).json({
    success: false,
    message: "Sesión ausente, inválida o vencida.",
  });
}