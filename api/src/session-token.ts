import jwt from "jsonwebtoken";

export const SESSION_SECONDS = 8 * 60 * 60;
const issuer = "sentinel-auth";
const audience = "sentinel-api";
const identifier = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function signSessionToken(userId: string, sessionId: string, secret: string): string {
  if (!identifier.test(userId) || !identifier.test(sessionId)) throw new Error("Invalid session identity");
  return jwt.sign({}, secret, {
    algorithm: "HS256", subject: userId, jwtid: sessionId,
    issuer, audience, expiresIn: SESSION_SECONDS,
  });
}

export function readSessionToken(token: string, secret: string, now = Math.floor(Date.now() / 1000)) {
  try {
    const payload = jwt.verify(token, secret, {
      algorithms: ["HS256"], issuer, audience, clockTimestamp: now,
    });
    if (typeof payload === "string" || typeof payload.sub !== "string" || !identifier.test(payload.sub)
      || typeof payload.jti !== "string" || !identifier.test(payload.jti) || typeof payload.exp !== "number") {
      return { valid: false as const, reason: "invalid" as const };
    }
    return { valid: true as const, userId: payload.sub, sessionId: payload.jti, expiresAt: payload.exp * 1000 };
  } catch (error) {
    return { valid: false as const, reason: error instanceof jwt.TokenExpiredError ? "expired" as const : "invalid" as const };
  }
}
