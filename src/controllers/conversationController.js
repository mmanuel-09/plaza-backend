import {
  createConversation,
  listConversations,
  getConversationById,
  markConversationAsRead,
  getUnreadSummary,
} from "../services/conversationService.js";

export async function createConversationController(req, res, next) {
  try {
    const conversation = await createConversation(
      req.participant.id,
      req.validatedBody.participantId
    );

    return res.status(201).json({
      success: true,
      data: conversation,
    });
  } catch (error) {
    next(error);
  }
}

export async function listConversationsController(req, res, next) {
  try {
    const conversations = await listConversations(req.participant.id);

    return res.status(200).json({
      success: true,
      data: conversations,
    });
  } catch (error) {
    next(error);
  }
}

export async function getUnreadSummaryController(req, res, next) {
  try {
    const data = await getUnreadSummary(req.participant.id);

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    next(error);
  }
}

export async function getConversationByIdController(req, res, next) {
  try {
    const conversation = await getConversationById(
      req.params.id,
      req.participant.id
    );

    return res.status(200).json({
      success: true,
      data: conversation,
    });
  } catch (error) {
    next(error);
  }
}

export async function markConversationAsReadController(req, res, next) {
  try {
    const data = await markConversationAsRead(
      req.validatedParams.id,
      req.participant.id
    );

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    next(error);
  }
}