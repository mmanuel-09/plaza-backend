import type { NextFunction, Request, Response } from "express";
import {
  createConversation,
  listConversations,
  getConversationById,
  markConversationAsRead,
  getUnreadSummary,
} from "../services/conversationService.js";
import type {
  ConversationIdParams,
  CreateConversationInput,
} from "../validators/conversationValidator.js";

// Crea o recupera una conversación con otro participante
export async function createConversationController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const body = req.validatedBody as CreateConversationInput;
    const conversation = await createConversation(
      req.participant!.id,
      body.participantId
    );

    res.status(201).json({
      success: true,
      data: conversation,
    });
  } catch (error: unknown) {
    next(error);
  }
}

// Lista todas las conversaciones del participante autenticado
export async function listConversationsController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const conversations = await listConversations(req.participant!.id);

    res.status(200).json({
      success: true,
      data: conversations,
    });
  } catch (error: unknown) {
    next(error);
  }
}

// Devuelve el conteo y detalle de mensajes entrantes no leídos
export async function getUnreadSummaryController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const data = await getUnreadSummary(req.participant!.id);

    res.status(200).json({
      success: true,
      data,
    });
  } catch (error: unknown) {
    next(error);
  }
}

// Obtiene una conversación verificando acceso del participante
export async function getConversationByIdController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const conversation = await getConversationById(
      req.params.id,
      req.participant!.id
    );

    res.status(200).json({
      success: true,
      data: conversation,
    });
  } catch (error: unknown) {
    next(error);
  }
}

// Actualiza lastReadAt de la conversación para el participante actual
export async function markConversationAsReadController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const params = req.validatedParams as ConversationIdParams;
    const data = await markConversationAsRead(
      params.id,
      req.participant!.id
    );

    res.status(200).json({
      success: true,
      data,
    });
  } catch (error: unknown) {
    next(error);
  }
}