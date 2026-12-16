import { z } from "zod";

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

export const createParticipantSessionSchema = z
  .object({
    username: usernameSchema,
    credential: z
      .string()
      .regex(/^[A-Za-z0-9_-]{43}$/, "La credencial no es válida."),
  })
  .strict();
