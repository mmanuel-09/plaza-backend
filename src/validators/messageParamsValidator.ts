import { z } from "zod";

// Valida el ObjectId del mensaje en params de ruta
export const messageIdParamsSchema = z
  .object({
    id: z
      .string()
      .regex(
        /^[a-f\d]{24}$/i,
        "El identificador del mensaje no es válido."
      ),
  })
  .strict();

// Tipo inferido para controladores y servicios
export type MessageIdParams = z.infer<typeof messageIdParamsSchema>;