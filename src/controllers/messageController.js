
import {
  listMessages,
  createMessage,
  deleteMessage,
} from "../services/messageService.js";

export async function listMessagesController(req, res, next) {
  try {
    const messages = await listMessages(
      req.params.id,
      req.participant.id
    );

    return res.status(200).json({
      success: true,
      data: messages,
    });
  } catch (error) {
    next(error);
  }
}

export async function createMessageController(req, res, next) {
  try {
    const message = await createMessage(
      req.params.id,
      req.participant.id,
      req.validatedBody.content
    );

    return res.status(201).json({
      success: true,
      data: message,
    });
  } catch (error) {
    next(error);
  }
}

export async function deleteMessageController(req, res, next) {
  try {
    const result = await deleteMessage(
      req.validatedParams.id,
      req.participant.id
    );

    return res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
}
