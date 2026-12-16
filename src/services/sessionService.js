import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { Session } from "../models/Session.js";
import { env } from "../config/env.js";

const SESSION_INACTIVITY_MS = 60 * 60 * 1000;

function hashToken(token) {
  return createHash("sha256")
    .update(token)
    .digest("hex");
}

export function hashSessionToken(token) {
  return hashToken(token);
}

export function createCsrfToken(sessionToken) {
  return createHmac("sha256", env.CSRF_SECRET)
    .update(sessionToken)
    .digest("base64url");
}

export function verifyCsrfToken(token, sessionToken) {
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

  return supplied.length === expected.length &&
    timingSafeEqual(supplied, expected);
}

export async function createSession(participantId, mongoSession) {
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

export async function findSessionByToken(token) {
  return findSessionByTokenHash(hashSessionToken(token));
}

export async function findSessionByTokenHash(tokenHash) {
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
    .populate({
      path: "participant",
      select: "_id name username",
    })
    .lean();
}

export async function renewSessionActivity(token) {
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

export async function revokeSession(token) {
  const tokenHash = hashToken(token);

  return Session.deleteOne({ tokenHash });
}
