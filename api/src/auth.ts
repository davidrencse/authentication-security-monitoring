import type { CookieOptions, Response } from "express";
import { config } from "./config.js";
import { asyncRoute } from "./async-route.js";
import { activeSession, openSession, type SessionIdentity } from "./session-store.js";
import { readSessionToken, signSessionToken, SESSION_SECONDS } from "./session-token.js";
import { recordEvent } from "./security-log.js";

export interface SessionUser extends SessionIdentity {
  sessionId: string;
  expiresAt: number;
}

declare global {
  namespace Express {
    interface Request {
      user?: SessionUser;
    }
  }
}

export const COOKIE = "sentinel_session";
export const cookieOptions: CookieOptions = {
  httpOnly: true, secure: config.isProd, sameSite: "strict", path: "/",
};

export async function issueSession(res: Response, user: { sub: string }): Promise<void> {
  const sessionId = await openSession(user.sub);
  const token = signSessionToken(user.sub, sessionId, config.jwtSecret);
  res.cookie(COOKIE, token, { ...cookieOptions, maxAge: SESSION_SECONDS * 1000 });
}

export const requireAuth = asyncRoute(async (req, res, next) => {
  const context = { ip: req.ip, userAgent: req.get("user-agent") };
  const token = req.cookies?.[COOKIE];
  if (typeof token !== "string") {
    await recordEvent({ ...context, action: "unauthorized", outcome: "blocked" });
    res.status(401).json({ error: "Not signed in" });
    return;
  }
  const claims = readSessionToken(token, config.jwtSecret);
  if (!claims.valid) {
    res.clearCookie(COOKIE, cookieOptions);
    await recordEvent({ ...context, action: claims.reason === "expired" ? "session_expired" : "invalid_token", outcome: "blocked" });
    res.status(401).json({ error: "Session expired or invalid" });
    return;
  }
  let user: SessionIdentity | null;
  try {
    user = await activeSession(claims.userId, claims.sessionId);
  } catch {
    res.status(503).json({ error: "Authentication temporarily unavailable" });
    return;
  }
  if (!user) {
    res.clearCookie(COOKIE, cookieOptions);
    await recordEvent({ ...context, userId: claims.userId, action: "session_expired", outcome: "blocked" });
    res.status(401).json({ error: "Session expired or invalid" });
    return;
  }
  req.user = { ...user, sessionId: claims.sessionId, expiresAt: claims.expiresAt };
  next();
});

export const requireAdmin = asyncRoute(async (req, res, next) => {
  if (req.user?.role !== "admin") {
    await recordEvent({ userId: req.user?.sub, email: req.user?.email, ip: req.ip,
      userAgent: req.get("user-agent"), action: "privilege_violation", outcome: "blocked" });
    res.status(403).json({ error: "Admins only" });
    return;
  }
  next();
});
