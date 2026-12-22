import "dotenv/config";
import { z } from "zod";

const frontendOriginSchema = z
  .string()
  .url()
  .refine((value) => {
    try {
      const url = new URL(value);

      return (
        ["http:", "https:"].includes(url.protocol) &&
        url.origin === value
      );
    } catch {
      return false;
    }
  }, "FRONTEND_URL debe ser un origen HTTP(S) sin ruta, query ni fragmento.");

const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),

  PORT: z.coerce
    .number()
    .int()
    .min(1)
    .max(65535)
    .default(4000),

  MONGODB_URI: z
    .string()
    .trim()
    .min(1, "MONGODB_URI es obligatoria."),

  CSRF_SECRET: z
    .string()
    .min(32, "CSRF_SECRET debe tener al menos 32 caracteres."),

  FRONTEND_URL: frontendOriginSchema,
});

const result = envSchema.safeParse(process.env);

if (!result.success) {
  const errors = result.error.issues
    .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
    .join("\n");

  throw new Error(
    `Error en la configuración del entorno:\n${errors}`
  );
}

export const env = result.data;
