import { z } from "zod";

// Contenido obligatorio y recortado para mensajes privados
export const createMessageSchema = z
  .object({
    content: z
      .string()
      .trim()
      .min(1, "El mensaje no puede estar vacío.")
      .max(5000, "El mensaje no puede superar los 5000 caracteres."),
  })
  .strict();

export type CreateMessageInput = z.infer<typeof createMessageSchema>;