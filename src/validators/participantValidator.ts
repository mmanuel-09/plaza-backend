import { z } from "zod";

// Normaliza y restringe el formato del apodo
const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, "El apodo debe tener al menos 3 caracteres.")
  .max(24, "El apodo no puede superar los 24 caracteres.")
  .regex(
    /^[a-z0-9._-]+$/,
    "El apodo solo puede contener letras, números, puntos, guiones y guiones bajos."
  );

// Payload de registro de participante
export const createParticipantSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "El nombre debe tener al menos 2 caracteres.")
      .max(50, "El nombre no puede superar los 50 caracteres."),

    username: usernameSchema,
  })
  .strict();

// Payload de login con credencial base64url de 32 bytes (43 caracteres)
export const createParticipantSessionSchema = z
  .object({
    username: usernameSchema,
    credential: z
      .string()
      .regex(/^[A-Za-z0-9_-]{43}$/, "La credencial no es válida."),
  })
  .strict();

export type CreateParticipantInput = z.infer<typeof createParticipantSchema>;
export type CreateParticipantSessionInput = z.infer<
  typeof createParticipantSessionSchema
>;