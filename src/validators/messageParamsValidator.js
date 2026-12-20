
import { z } from "zod";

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
