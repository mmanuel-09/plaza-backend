import type { CookieOptions, Response } from "express";
import { env } from "./env.js";

export const SESSION_COOKIE_NAME = "plaza_session";

export const SESSION_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: env.NODE_ENV === "production",
  sameSite: env.NODE_ENV === "production" ? "none" : "lax",
  path: "/",
} satisfies CookieOptions;

export function setSessionCookie(
  res: Response,
  token: string,
  expiresAt: Date
): void {
  res.cookie(SESSION_COOKIE_NAME, token, {
    ...SESSION_COOKIE_OPTIONS,
    expires: expiresAt,
  });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE_NAME, SESSION_COOKIE_OPTIONS);
}