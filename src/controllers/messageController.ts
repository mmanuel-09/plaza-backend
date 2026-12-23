import type { NextFunction, Request, Response } from "express";
import {
  listMessages,
  createMessage,
  deleteMessage,
} from "../services/messageService.js";
import type { MessageIdParams } from "../validators/messageParamsValidator.js";
import type { CreateMessageInput } from "../validators/messageValidator.js";

// Lista los mensajes recientes de una conversación
export async function listMessagesController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const messages = await listMessages(
      req.params.id,
      req.participant!.id
    );

    res.status(200).json({
      success: true,
      data: messages,
    });
  } catch (error: unknown) {
    next(error);
  }
}

// Crea un mensaje nuevo dentro de la conversación indicada
export async function createMessageController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const body = req.validatedBody as CreateMessageInput;
    const message = await createMessage(
      req.params.id,
      req.participant!.id,
      body.content
    );

    res.status(201).json({
      success: true,
      data: message,
    });
  } catch (error: unknown) {
    next(error);
  }
}

// Elimina un mensaje propio del participante autenticado
export async function deleteMessageController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const params = req.validatedParams as MessageIdParams;
    const result = await deleteMessage(
      params.id,
      req.participant!.id
    );

    res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error: unknown) {
    next(error);
  }
}