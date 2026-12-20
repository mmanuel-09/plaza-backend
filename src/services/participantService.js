import {
  createHash,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import mongoose from "mongoose";
import { Participant } from "../models/Participant.js";
import { createSession } from "./sessionService.js";

function hashCredential(credential) {
  return createHash("sha256")
    .update(credential)
    .digest("hex");
}

export async function createParticipant({ name, username }) {
  const normalizedUsername = username.trim().toLowerCase();

  // La credencial tiene 256 bits de aleatoriedad.
  const credential = randomBytes(32).toString("base64url");
  const credentialHash = hashCredential(credential);
  const mongoSession = await mongoose.startSession();
  let result;

  try {
    await mongoSession.withTransaction(async () => {
      const participant = await new Participant({
        name: name.trim(),
        username: normalizedUsername,
        credentialHash,
      }).save({ session: mongoSession });

      const session = await createSession(participant._id, mongoSession);

      result = {
        participant: {
          id: participant._id.toString(),
          name: participant.name,
          username: participant.username,
          createdAt: participant.createdAt,
        },
        credential,
        session,
      };
    });

    return result;
  } catch (error) {
    // La restricción unique de MongoDB resuelve posibles
    // intentos simultáneos de registrar el mismo apodo.
    if (
      error.code === 11000 &&
      error.keyPattern?.username
    ) {
      const conflictError = new Error(
        "Este apodo ya está registrado."
      );

      conflictError.status = 409;
      throw conflictError;
    }

    throw error;
  } finally {
    await mongoSession.endSession();
  }
}

export async function verifyParticipantLogin(username, credential) {
  const participant = await Participant.findOne({ username })
    .select("_id name username createdAt +credentialHash")
    .lean();

  if (!participant) {
    return { found: false, participant: null };
  }

  const suppliedHash = Buffer.from(hashCredential(credential), "hex");
  const storedHash = Buffer.from(participant.credentialHash, "hex");
  const credentialIsValid =
    storedHash.length === suppliedHash.length &&
    timingSafeEqual(suppliedHash, storedHash);

  if (!credentialIsValid) {
    return { found: true, participant: null };
  }

  const { credentialHash, ...safeParticipant } = participant;
  return { found: true, participant: safeParticipant };
}

export async function listOtherParticipants(excludedParticipantId) {
  const participants = await Participant.find({
    _id: { $ne: excludedParticipantId },
  })
    .select("_id name username createdAt")
    .sort({ createdAt: -1, _id: -1 })
    .lean();

  return participants.map(({ _id, name, username, createdAt }) => ({
    id: _id.toString(),
    name,
    username,
    createdAt,
  }));
}