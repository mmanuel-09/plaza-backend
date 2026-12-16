import cookieParser from "cookie-parser";
import { SESSION_COOKIE_NAME } from "../config/session.js";
import {
  findSessionByToken,
  findSessionByTokenHash,
  hashSessionToken,
} from "../services/sessionService.js";
import { isAllowedOrigin } from "../middlewares/validateOrigin.js";

const socketRecordsBySessionHash = new Map();
const socketRecords = new WeakMap();
const MAX_TIMER_DELAY_MS = 2 ** 31 - 1;

function getParticipantIdentity(session) {
  return {
    id: session.participant._id.toString(),
    name: session.participant.name,
    username: session.participant.username,
  };
}

function removeSocketRecord(record) {
  if (socketRecords.get(record.socket) !== record) {
    return;
  }

  socketRecords.delete(record.socket);
  clearTimeout(record.timer);

  const sessionRecords = socketRecordsBySessionHash.get(record.sessionHash);
  sessionRecords?.delete(record);

  if (sessionRecords?.size === 0) {
    socketRecordsBySessionHash.delete(record.sessionHash);
  }

  delete record.socket.data.sessionTokenHash;
}

function disconnectSocketRecord(record) {
  if (socketRecords.get(record.socket) !== record) {
    return;
  }

  removeSocketRecord(record);
  record.socket.disconnect(true);
}

function scheduleSocketExpiry(record, expiresAt) {
  const expiresAtMs = new Date(expiresAt).getTime();

  if (!Number.isFinite(expiresAtMs)) {
    disconnectSocketRecord(record);
    return;
  }

  clearTimeout(record.timer);
  const generation = ++record.generation;
  const delay = Math.min(
    Math.max(expiresAtMs - Date.now(), 0),
    MAX_TIMER_DELAY_MS
  );

  record.timer = setTimeout(async () => {
    if (
      socketRecords.get(record.socket) !== record ||
      record.generation !== generation
    ) {
      return;
    }

    try {
      const currentSession = await findSessionByTokenHash(record.sessionHash);

      if (
        socketRecords.get(record.socket) !== record ||
        record.generation !== generation
      ) {
        return;
      }

      if (!currentSession) {
        disconnectSocketRecord(record);
        return;
      }

      scheduleSocketExpiry(record, currentSession.expiresAt);
    } catch {
      disconnectSocketRecord(record);
    }
  }, delay);

  record.timer.unref?.();
}

function trackSocket(socket, sessionHash, expiresAt) {
  const record = {
    socket,
    sessionHash,
    timer: null,
    generation: 0,
  };
  const sessionRecords = socketRecordsBySessionHash.get(sessionHash) ?? new Set();

  sessionRecords.add(record);
  socketRecordsBySessionHash.set(sessionHash, sessionRecords);
  socketRecords.set(socket, record);
  socket.data.sessionTokenHash = sessionHash;
  socket.once("disconnect", () => removeSocketRecord(record));
  scheduleSocketExpiry(record, expiresAt);
}

function validateSessionHash(sessionHash) {
  if (typeof sessionHash !== "string" || !/^[a-f0-9]{64}$/i.test(sessionHash)) {
    throw new TypeError("Se requiere un hash de sesión válido.");
  }
}

export function updateSocketSessionExpiry(sessionHash, expiresAt) {
  validateSessionHash(sessionHash);

  const sessionRecords = socketRecordsBySessionHash.get(sessionHash);

  if (!sessionRecords) {
    return 0;
  }

  for (const record of sessionRecords) {
    scheduleSocketExpiry(record, expiresAt);
  }

  return sessionRecords.size;
}

export function disconnectSocketsForSession(sessionHash) {
  validateSessionHash(sessionHash);

  const sessionRecords = socketRecordsBySessionHash.get(sessionHash);

  if (!sessionRecords) {
    return 0;
  }

  const records = [...sessionRecords];

  for (const record of records) {
    disconnectSocketRecord(record);
  }

  return records.length;
}

export function configureSocketAuthentication(io) {
  io.engine.use(cookieParser());
  io.use(authenticateSocketConnection);
}

export async function authenticateSocketConnection(socket, next) {
  if (!isAllowedOrigin(socket.handshake.headers.origin)) {
    return next(new Error("Origen no permitido."));
  }

  const sessionToken = socket.request.cookies?.[SESSION_COOKIE_NAME];

  if (
    typeof sessionToken !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(sessionToken)
  ) {
    return next(new Error("Sesión ausente o inválida."));
  }

  try {
    const session = await findSessionByToken(sessionToken);

    if (!session?.participant) {
      return next(new Error("Sesión ausente, inválida o vencida."));
    }

    const sessionHash = hashSessionToken(sessionToken);
    socket.data.participant = getParticipantIdentity(session);
    trackSocket(socket, sessionHash, session.expiresAt);

    socket.use(async (_packet, nextEvent) => {
      try {
        const currentSession = await findSessionByToken(
          socket.request.cookies?.[SESSION_COOKIE_NAME]
        );

        if (!currentSession?.participant) {
          const record = socketRecords.get(socket);
          if (record) {
            disconnectSocketRecord(record);
          } else {
            socket.disconnect(true);
          }
          return nextEvent(new Error("Sesión ausente, inválida o vencida."));
        }

        socket.data.participant = getParticipantIdentity(currentSession);
        updateSocketSessionExpiry(
          sessionHash,
          currentSession.expiresAt
        );
        return nextEvent();
      } catch {
        const record = socketRecords.get(socket);
        if (record) {
          disconnectSocketRecord(record);
        } else {
          socket.disconnect(true);
        }
        return nextEvent(new Error("No se pudo validar la sesión."));
      }
    });

    return next();
  } catch {
    return next(new Error("No se pudo validar la sesión."));
  }
}
