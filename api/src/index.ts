import express, { type NextFunction, type Request, type Response } from "express";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import { config } from "./config.js";
import { closeDb, initDb, query } from "./db.js";
import { appLog, recordEvent, reopenSecurityLog, flushSecurityLog } from "./security-log.js";
import { closeStreams } from "./bus.js";
import authRoutes from "./routes/auth.js";
import monitorRoutes from "./routes/monitor.js";
import webhookRoutes from "./routes/webhooks.js";

const app = express();
app.set("trust proxy", config.trustedProxies.length ? config.trustedProxies : false);
app.use(helmet());
app.use("/api", (_req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
app.use("/api", (req, res, next) => {
  const origin = req.get("origin");
  if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method) && origin && !config.allowedOrigins.includes(origin)) {
    void recordEvent({ action: "unauthorized", outcome: "blocked", ip: req.ip, userAgent: req.get("user-agent") })
      .then(() => { res.status(403).json({ error: "Request origin not allowed" }); }).catch(next);
    return;
  }
  next();
});
app.use("/api/webhooks", webhookRoutes);
app.use(express.json({ limit: "256kb", inflate: false }));
app.use(cookieParser());

app.get("/api/health", (_req, res) => res.json({ ok: true }));
app.get("/api/ready", async (_req, res) => {
  try {
    await query("SELECT 1 FROM dual");
    res.json({ ok: true, database: "connected" });
  } catch {
    res.status(503).json({ ok: false, database: "unavailable" });
  }
});
app.use("/api/auth", authRoutes);
app.use("/api/monitor", monitorRoutes);
app.use("/api", (_req, res) => { res.status(404).json({ error: "Not found" }); });

app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) { next(err); return; }
  const candidate = err as { status?: number; code?: string } | null;
  const status = candidate && [400, 413, 415].includes(candidate.status ?? 0) ? candidate.status! : 500;
  const code = typeof candidate?.code === "string" && /^[A-Z0-9_-]{1,40}$/.test(candidate.code) ? candidate.code : undefined;
  if (status === 500) appLog.error({ code }, "request failed");
  else appLog.warn({ status }, "request body rejected");
  const send = () => { res.status(status).json({ error: status === 500 ? "Internal error" : "Invalid request body" }); };
  const action = req.path === "/api/auth/login" ? "login" : req.path === "/api/auth/register" ? "register" : null;
  if (action && status !== 500) {
    void recordEvent({ action, outcome: "failure", ip: req.ip, userAgent: req.get("user-agent") }).then(send).catch(next);
  } else send();
});

try { await initDb(); } catch {
  appLog.fatal("database initialization failed");
  flushSecurityLog();
  process.exit(1);
}
const server = app.listen(config.port, () => appLog.info({ port: config.port }, "api listening"));
process.on("SIGUSR2", reopenSecurityLog);

let shuttingDown = false;
for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    if (shuttingDown) return;
    shuttingDown = true;
    closeStreams();
    const deadline = setTimeout(() => {
      server.closeAllConnections();
      void closeDb().finally(() => { flushSecurityLog(); process.exit(1); });
    }, 15000);
    deadline.unref();
    server.close(() => { clearTimeout(deadline); void closeDb().finally(() => { flushSecurityLog(); process.exit(0); }); });
  });
}
