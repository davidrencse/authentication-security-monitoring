import { Router, json, type Request, type Response, type NextFunction } from "express";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { config } from "../config.js";
import { query } from "../db.js";
import { publish, type Alert } from "../bus.js";
import { appLog } from "../security-log.js";
import { asyncRoute } from "../async-route.js";
import { normalizeDatadog, normalizeWazuh } from "../alert-input.js";

const router = Router();
const parseAlert = json({ limit: "64kb", inflate: false });

function verifySecret(secret: string) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const given = Buffer.from(req.get("x-sentinel-secret") ?? "");
    const expected = Buffer.from(secret);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    next();
  };
}

async function saveAlert(a: Omit<Alert, "id" | "createdAt">, metadata: unknown): Promise<Alert> {
  const alert: Alert = { ...a, id: randomUUID(), createdAt: new Date().toISOString() };
  await query(
    `INSERT INTO alerts (id, source, severity, title, email, ip, raw_payload)
     VALUES (:id, :source, :severity, :title, :email, :ip, :rawPayload)`,
    {
      id: alert.id,
      source: alert.source,
      severity: alert.severity,
      title: alert.title,
      email: alert.email,
      ip: alert.ip,
      rawPayload: JSON.stringify(metadata),
    },
  );
  appLog.info({ alertId: alert.id, source: alert.source }, "alert received");
  publish({ type: "alert", data: alert });
  return alert;
}

router.post("/datadog", verifySecret(config.datadogWebhookSecret), parseAlert, asyncRoute(async (req, res) => {
  const normalized = normalizeDatadog(req.body);
  if (!normalized) { res.status(400).json({ error: "Invalid alert payload" }); return; }
  const { metadata, ...fields } = normalized;
  const alert = await saveAlert(fields, metadata);
  res.status(202).json({ id: alert.id });
}));

router.post("/wazuh", verifySecret(config.wazuhWebhookSecret), parseAlert, asyncRoute(async (req, res) => {
  const normalized = normalizeWazuh(req.body);
  if (!normalized) { res.status(400).json({ error: "Invalid alert payload" }); return; }
  const { metadata, ...fields } = normalized;
  const alert = await saveAlert(fields, metadata);
  res.status(202).json({ id: alert.id });
}));

export default router;
