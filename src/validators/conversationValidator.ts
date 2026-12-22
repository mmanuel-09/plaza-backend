import { z } from "zod";

// Body al iniciar conversación; .strict() rechaza campos extra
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

// Valida el ObjectId de la conversación en params de ruta
export const conversationIdParamsSchema = z
  .object({
    id: z
      .string()
      .regex(
        /^[a-f\d]{24}$/i,
        "El identificador de la conversación no es válido."
      ),
  })
  .strict();

// Tipos inferidos para servicios y controladores
export type CreateConversationInput = z.infer<typeof createConversationSchema>;
export type ConversationIdParams = z.infer<typeof conversationIdParamsSchema>;