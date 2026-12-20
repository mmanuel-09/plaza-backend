
import mongoose from "mongoose";
import { Conversation } from "../models/conversation.js";
import { Message } from "../models/message.js";

const DEFAULT_MESSAGE_LIMIT = 50;

function createRequestError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function requireValidId(id) {
  if (typeof id !== "string" || !/^[a-f\d]{24}$/i.test(id)) {
    throw createRequestError(400, "El identificador no es válido.");
  }

  return new mongoose.Types.ObjectId(id);
}

function toMessageDto(message) {
  return {
    id: message._id.toString(),
    conversationId: message.conversation.toString(),
    senderId: message.sender.toString(),
    content: message.content,
    createdAt: message.createdAt,
  };
}

async function findConversationForParticipant(
  conversationId,
  participantId,
  session = null
) {
  const conversationObjectId = requireValidId(conversationId);
  const participantObjectId = requireValidId(participantId);

  let query = Conversation.findOne({
    _id: conversationObjectId,
    participants: participantObjectId,
  });

  if (session) {
    query = query.session(session);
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

export async function listMessages(
  conversationId,
  authenticatedParticipantId
) {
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

export async function createMessage(
  conversationId,
  authenticatedParticipantId,
  content
) {
  const participantObjectId = requireValidId(
    authenticatedParticipantId
  );

  if (typeof content !== "string" || !content.trim()) {
    throw createRequestError(
      400,
      "El mensaje no puede estar vacío."
    );
  }

  const normalizedContent = content.trim();

  if (normalizedContent.length > 5000) {
    throw createRequestError(
      400,
      "El mensaje no puede superar los 5000 caracteres."
    );
  }

  const session = await mongoose.startSession();
  let createdMessage;

  try {
    await session.withTransaction(async () => {
      const conversation = await findConversationForParticipant(
        conversationId,
        participantObjectId.toString(),
        session
      );

      const senderId = conversation.participants.find(
        (id) => id.equals(participantObjectId)
      );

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

export async function deleteMessage(
  messageId,
  authenticatedParticipantId
) {
  const messageObjectId = requireValidId(messageId);
  const participantObjectId = requireValidId(
    authenticatedParticipantId
  );

  const session = await mongoose.startSession();
  let deletedMessageId;

  try {
    await session.withTransaction(async () => {
      const message = await Message.findById(messageObjectId).session(
        session
      );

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
