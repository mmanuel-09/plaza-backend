import { z } from "zod";

export const createConversationSchema = z
  .object({
    participantId: z
      .string()
      .trim()
      .regex(
        /^[a-f\d]{24}$/i,
        "El identificador del participante no es válido."
      ),
  })
  .strict();

export const conversationIdParamsSchema = z
  .object({
    id: z
      .string()
      .regex(/^[a-f\d]{24}$/i, "El identificador de la conversación no es válido."),
  })
  .strict();