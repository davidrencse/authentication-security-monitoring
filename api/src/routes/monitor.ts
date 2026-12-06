import { Router } from "express";
import { requireAuth } from "../auth.js";
import { query } from "../db.js";
import { addClient } from "../bus.js";
import { asyncRoute } from "../async-route.js";

const router = Router();
router.use(requireAuth);

/** Admins get all rows; users get rows about their own email. */
function scope(role: string, email: string) {
  return role === "admin"
    ? { where: "", binds: {} }
    : { where: "WHERE LOWER(email) = :email", binds: { email: email.toLowerCase() } };
}

router.get("/events", asyncRoute(async (req, res) => {
  const { where, binds } = scope(req.user!.role, req.user!.email);
  const rows = await query(
    `SELECT id AS "id", user_id AS "userId", email AS "email", action AS "action",
            outcome AS "outcome", ip AS "ip", created_at AS "createdAt"
     FROM security_events ${where} ORDER BY created_at DESC FETCH FIRST 100 ROWS ONLY`,
    binds,
  );
  res.json(rows);
}));

router.get("/alerts", asyncRoute(async (req, res) => {
  const { where, binds } = scope(req.user!.role, req.user!.email);
  const rows = await query(
    `SELECT id AS "id", source AS "source", severity AS "severity", title AS "title",
            email AS "email", ip AS "ip", created_at AS "createdAt"
     FROM alerts ${where} ORDER BY created_at DESC FETCH FIRST 100 ROWS ONLY`,
    binds,
  );
  res.json(rows);
}));

router.get("/stats", asyncRoute(async (req, res) => {
  const { where, binds } = scope(req.user!.role, req.user!.email);
  const and = where ? `${where} AND` : "WHERE";
  const [row] = await query(
    `SELECT
       (SELECT COUNT(*) FROM security_events ${and} action = 'login' AND outcome = 'success'
          AND created_at > SYSTIMESTAMP - INTERVAL '1' DAY) AS "logins24h",
       (SELECT COUNT(*) FROM security_events ${and} outcome IN ('failure','blocked')
          AND created_at > SYSTIMESTAMP - INTERVAL '1' DAY) AS "failures24h",
       (SELECT COUNT(*) FROM alerts ${and} created_at > SYSTIMESTAMP - INTERVAL '1' DAY) AS "alerts24h"
     FROM dual`,
    binds,
  );
  res.json(row);
}));

/** Server-Sent Events: live security events + SIEM/Datadog alerts pushed back to clients. */
router.get("/stream", (req, res) => {
  res.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();
  res.write("retry: 5000\n\n");
  const remove = addClient({
    userId: req.user!.sub,
    email: req.user!.email,
    role: req.user!.role,
    sessionId: req.user!.sessionId,
    expiresAt: req.user!.expiresAt,
    res,
  });
  res.on("close", remove);
});

export default router;
