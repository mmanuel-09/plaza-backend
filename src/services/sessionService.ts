import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import type { ClientSession, Types } from "mongoose";
import { Session } from "../models/Session.js";
import { env } from "../config/env.js";

const SESSION_INACTIVITY_MS = 60 * 60 * 1000;

export interface CreatedSession {
  sessionToken: string;
  csrfToken: string;
  expiresAt: Date;
}

// Identidad mínima populada desde la sesión activa
export interface SessionParticipant {
  _id: Types.ObjectId;
  name: string;
  username: string;
}

function hashToken(token: string): string {
  return createHash("sha256")
    .update(token)
    .digest("hex");
}

export function hashSessionToken(token: string): string {
  return hashToken(token);
}

// Firma HMAC del token CSRF ligada al token de sesión actual
export function createCsrfToken(sessionToken: string): string {
  return createHmac("sha256", env.CSRF_SECRET)
    .update(sessionToken)
    .digest("base64url");
}

// Comparación en tiempo constante para evitar timing attacks
export function verifyCsrfToken(
  token: unknown,
  sessionToken: unknown
): boolean {
  if (
    typeof token !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(token) ||
    typeof sessionToken !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(sessionToken)
  ) {
    return false;
  }

  const supplied = Buffer.from(token, "ascii");
  const expected = Buffer.from(createCsrfToken(sessionToken), "ascii");

  return (
    supplied.length === expected.length &&
    timingSafeEqual(supplied, expected)
  );
}

// Crea y persiste una sesión (acepta transacción opcional)
export async function createSession(
  participantId: Types.ObjectId | string,
  mongoSession?: ClientSession | null
): Promise<CreatedSession> {
  const sessionToken = randomBytes(32).toString("base64url");
  const csrfToken = createCsrfToken(sessionToken);

  const lastActivityAt = new Date();
  const expiresAt = new Date(
    lastActivityAt.getTime() + SESSION_INACTIVITY_MS
  );

  const sessionDocument = new Session({
    participant: participantId,
    tokenHash: hashToken(sessionToken),
    lastActivityAt,
    expiresAt,
  });

  if (mongoSession) {
    await sessionDocument.save({ session: mongoSession });
  } else {
    await sessionDocument.save();
  }

  return {
    sessionToken,
    csrfToken,
    expiresAt,
  };
}

export async function findSessionByToken(token: string) {
  return findSessionByTokenHash(hashSessionToken(token));
}

// Busca sesión vigente por hash SHA-256 (expiración deslizante de 1 h)
export async function findSessionByTokenHash(tokenHash: unknown) {
  if (typeof tokenHash !== "string" || !/^[a-f0-9]{64}$/i.test(tokenHash)) {
    return null;
  }

  return Session.findOne({
    tokenHash,
    lastActivityAt: { $type: "date" },
    $expr: {
      $and: [
        { $gt: ["$expiresAt", "$$NOW"] },
        {
          $lt: [
            { $subtract: ["$$NOW", "$lastActivityAt"] },
            SESSION_INACTIVITY_MS,
          ],
        },
      ],
    },
  })
    // Tipa el documento populado en lugar de ObjectId
    .populate<{ participant: SessionParticipant | null }>({
      path: "participant",
      select: "_id name username",
    })
    .lean();
}

// Extiende lastActivityAt y expiresAt usando pipeline atómico
export async function renewSessionActivity(token: string) {
  return Session.findOneAndUpdate(
    {
      tokenHash: hashToken(token),
      lastActivityAt: { $type: "date" },
      $expr: {
        $and: [
          { $gt: ["$expiresAt", "$$NOW"] },
          {
            $lt: [
              { $subtract: ["$$NOW", "$lastActivityAt"] },
              SESSION_INACTIVITY_MS,
            ],
          },
        ],
      },
    },
    [
      {
        $set: {
          lastActivityAt: { $max: ["$lastActivityAt", "$$NOW"] },
        },
      },
      {
        $set: {
          expiresAt: {
            $add: ["$lastActivityAt", SESSION_INACTIVITY_MS],
          },
        },
      },
    ],
    {
      returnDocument: "after",
      timestamps: false,
      updatePipeline: true,
    }
  ).lean();
}

export async function revokeSession(token: string) {
  const tokenHash = hashToken(token);

  return Session.deleteOne({ tokenHash });
}