import mongoose, { type ClientSession, type Types } from "mongoose";
import { Conversation } from "../models/conversation.js";
import { Message } from "../models/message.js";

const DEFAULT_MESSAGE_LIMIT = 50;

interface HttpError extends Error {
  status: number;
}

interface MessageSource {
  _id: Types.ObjectId | string;
  conversation: Types.ObjectId | string;
  sender: Types.ObjectId | string;
  content: string;
  createdAt: Date;
}

export interface MessageDto {
  id: string;
  conversationId: string;
  senderId: string;
  content: string;
  createdAt: Date;
}

function createRequestError(status: number, message: string): HttpError {
  const error = new Error(message) as HttpError;
  error.status = status;
  return error;
}

function requireValidId(id: unknown): Types.ObjectId {
  if (typeof id !== "string" || !/^[a-f\d]{24}$/i.test(id)) {
    throw createRequestError(400, "El identificador no es válido.");
  }

  return new mongoose.Types.ObjectId(id);
}

function toMessageDto(message: MessageSource): MessageDto {
  return {
    id: message._id.toString(),
    conversationId: message.conversation.toString(),
    senderId: message.sender.toString(),
    content: message.content,
    createdAt: message.createdAt,
  };
}

// Verifica que la conversación exista y el participante tenga acceso
async function findConversationForParticipant(
  conversationId: unknown,
  participantId: unknown,
  session: ClientSession | null = null
) {
  const conversationObjectId = requireValidId(conversationId);
  const participantObjectId = requireValidId(participantId);

  const query = Conversation.findOne({
    _id: conversationObjectId,
    participants: participantObjectId,
  });

  if (session) {
    query.session(session);
  }

  const conversation = await query;

  if (!conversation) {
    throw createRequestError(
      404,
      "La conversación no existe o no tenés acceso a ella."
    );
  }

  return conversation;
}

// Trae los últimos mensajes en orden cronológico ascendente
export async function listMessages(
  conversationId: unknown,
  authenticatedParticipantId: unknown
): Promise<MessageDto[]> {
  const conversation = await findConversationForParticipant(
    conversationId,
    authenticatedParticipantId
  );

  const messages = await Message.find({
    conversation: conversation._id,
  })
    .sort({ createdAt: -1, _id: -1 })
    .limit(DEFAULT_MESSAGE_LIMIT)
    .lean();

  return messages.reverse().map(toMessageDto);
}

// Guarda el mensaje y avanza lastMessageAt atómicamente con $max
export async function createMessage(
  conversationId: unknown,
  authenticatedParticipantId: unknown,
  content: unknown
): Promise<MessageDto> {
  const participantObjectId = requireValidId(authenticatedParticipantId);

  if (typeof content !== "string" || !content.trim()) {
    throw createRequestError(400, "El mensaje no puede estar vacío.");
  }

  const normalizedContent = content.trim();

  if (normalizedContent.length > 5000) {
    throw createRequestError(
      400,
      "El mensaje no puede superar los 5000 caracteres."
    );
  }

  const session = await mongoose.startSession();
  let createdMessage: MessageSource | undefined;

  try {
    await session.withTransaction(async () => {
      const conversation = await findConversationForParticipant(
        conversationId,
        participantObjectId.toString(),
        session
      );

      const senderId = conversation.participants.find((id) =>
        id.equals(participantObjectId)
      );

      if (!senderId) {
        throw createRequestError(
          404,
          "La conversación no existe o no tenés acceso a ella."
        );
      }

      const message = new Message({
        conversation: conversation._id,
        sender: senderId,
        content: normalizedContent,
      });

      await message.save({ session });

      await Conversation.updateOne(
        { _id: conversation._id },
        {
          $max: {
            lastMessageAt: message.createdAt,
          },
        },
        { session }
      );

      createdMessage = message;
    });
  } finally {
    await session.endSession();
  }

  if (!createdMessage) {
    throw new Error("No se pudo completar la creación del mensaje.");
  }

  return toMessageDto(createdMessage);
}

// Elimina el mensaje solo si pertenece al autor y recalcula lastMessageAt
export async function deleteMessage(
  messageId: unknown,
  authenticatedParticipantId: unknown
): Promise<{ id: string }> {
  const messageObjectId = requireValidId(messageId);
  const participantObjectId = requireValidId(authenticatedParticipantId);

  const session = await mongoose.startSession();
  let deletedMessageId: string | undefined;

  try {
    await session.withTransaction(async () => {
      const message =
        await Message.findById(messageObjectId).session(session);

      if (!message) {
        throw createRequestError(404, "El mensaje no existe.");
      }

      const conversation = await Conversation.findOne({
        _id: message.conversation,
        participants: participantObjectId,
      }).session(session);

      if (!conversation) {
        throw createRequestError(
          404,
          "El mensaje no existe o no tenés acceso a esa conversación."
        );
      }

      if (!message.sender.equals(participantObjectId)) {
        throw createRequestError(
          403,
          "No tenés permiso para eliminar este mensaje."
        );
      }

      const result = await Message.deleteOne(
        {
          _id: message._id,
          conversation: conversation._id,
          sender: participantObjectId,
        },
        { session }
      );

      if (result.deletedCount !== 1) {
        throw createRequestError(
          404,
          "El mensaje ya no existe o no pudo eliminarse."
        );
      }

      const latestMessage = await Message.findOne({
        conversation: conversation._id,
      })
        .sort({ createdAt: -1, _id: -1 })
        .select("createdAt")
        .session(session)
        .lean();

      await Conversation.updateOne(
        { _id: conversation._id },
        {
          $set: {
            lastMessageAt: latestMessage?.createdAt ?? null,
          },
        },
        { session }
      );

      deletedMessageId = message._id.toString();
    });
  } finally {
    await session.endSession();
  }

  if (!deletedMessageId) {
    throw new Error("No se pudo completar la eliminación del mensaje.");
  }

  return {
    id: deletedMessageId,
  };
}