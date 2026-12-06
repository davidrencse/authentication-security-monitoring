import { randomUUID } from "node:crypto";
import { query } from "./db.js";
import { SESSION_SECONDS } from "./session-token.js";

export interface SessionIdentity {
  sub: string;
  email: string;
  role: "admin" | "user";
}

export async function openSession(userId: string): Promise<string> {
  const sessionId = randomUUID();
  await query(
    `INSERT INTO sessions (id, user_id, expires_at)
     VALUES (:sessionId, :userId, SYSTIMESTAMP + NUMTODSINTERVAL(:ttlSeconds, 'SECOND'))`,
    { sessionId, userId, ttlSeconds: SESSION_SECONDS },
  );
  return sessionId;
}

export async function activeSession(userId: string, sessionId: string): Promise<SessionIdentity | null> {
  const [user] = await query<SessionIdentity>(
    `SELECT u.id AS "sub", u.email AS "email", u.role AS "role"
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.id = :sessionId AND s.user_id = :userId
       AND s.revoked_at IS NULL AND s.expires_at > SYSTIMESTAMP`,
    { sessionId, userId },
  );
  return user && (user.role === "user" || user.role === "admin") ? user : null;
}

export async function revokeSession(userId: string, sessionId: string): Promise<void> {
  await query(
    `UPDATE sessions SET revoked_at = SYSTIMESTAMP
     WHERE id = :sessionId AND user_id = :userId AND revoked_at IS NULL`,
    { sessionId, userId },
  );
}
