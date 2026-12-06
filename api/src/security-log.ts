import { chmodSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import pino from "pino";
import { config } from "./config.js";
import { query } from "./db.js";
import { publish, type SecurityEvent } from "./bus.js";
import { safeErrorCode, sanitizeText } from "./sanitization.js";

mkdirSync(dirname(config.logFile), { recursive: true });

const fileDestination = pino.destination({ dest: config.logFile, mkdir: true, sync: false, mode: 0o640 });
try { chmodSync(config.logFile, 0o640); } catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}
const logger = pino(
  {
    base: { service: "sentinel-auth" }, timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: ["password", "token", "secret", "authorization", "cookie", "req.body", "req.headers", "res.headers",
        "*.password", "*.token", "*.secret", "*.authorization", "*.cookie", "*.api_key"],
      censor: "[REDACTED]",
    },
  },
  pino.multistream([
    { stream: process.stdout },
    { stream: fileDestination },
  ]),
);

export const appLog = logger.child({ kind: "app" });
export function reopenSecurityLog(): void { fileDestination.reopen(); }
export function flushSecurityLog(): void { fileDestination.flushSync(); }

export async function recordEvent(e: {
  userId?: string | null;
  email?: string | null;
  action: string;
  outcome: "success" | "failure" | "blocked";
  ip?: string | null;
  userAgent?: string | null;
}): Promise<void> {
  const userAgent = e.userAgent ? sanitizeText(e.userAgent, 512) : null;
  const event: SecurityEvent = {
    id: randomUUID(),
    userId: e.userId ?? null,
    email: e.email ?? null,
    action: e.action,
    outcome: e.outcome,
    ip: e.ip ?? null,
    createdAt: new Date().toISOString(),
  };

  logger.info(
    {
      kind: "security",
      sentinel: true,
      event_id: event.id,
      evt: { name: `authentication.${e.action}`, outcome: e.outcome },
      usr: { id: event.userId, email: event.email },
      network: { client: { ip: event.ip } },
      http: { useragent: userAgent },
    },
    `auth ${e.action} ${e.outcome}`,
  );

  try {
    await query(
      `INSERT INTO security_events (id, user_id, email, action, outcome, ip, user_agent)
       VALUES (:id, :userId, :email, :action, :outcome, :ip, :ua)`,
      {
        id: event.id,
        userId: event.userId,
        email: event.email,
        action: event.action,
        outcome: event.outcome,
        ip: event.ip,
        ua: userAgent,
      },
    );
  } catch (err) {
    appLog.error({ code: safeErrorCode(err), eventId: event.id }, "failed to persist security event");
  }

  publish({ type: "event", data: event });
}
