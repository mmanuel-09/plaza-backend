import "express";
import "cookie-parser";

// Extiende Express.Request con los campos que inyectan los middlewares
declare global {
  namespace Express {
    interface Request {
      participant?: {
        id: string;
        name: string;
        username: string;
      };
      validatedParams?: unknown;
      validatedBody?: unknown;
    }
  }
}