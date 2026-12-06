import { Router } from "express";
import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import rateLimit from "express-rate-limit";
import { query } from "../db.js";
import { COOKIE, cookieOptions, issueSession, requireAuth } from "../auth.js";
import { recordEvent } from "../security-log.js";
import { asyncRoute } from "../async-route.js";
import { credentials } from "../credentials.js";
import { applyLoginAttempt } from "../login-attempt.js";
import { revokeSession } from "../session-store.js";
import { disconnectSession } from "../bus.js";

const router = Router();

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false,
  validate: { xForwardedForHeader: false },
  handler: asyncRoute(async (req, res) => {
    await recordEvent({ action: "rate_limit", outcome: "blocked", ip: req.ip, userAgent: req.get("user-agent") });
    res.status(429).json({ error: "Too many authentication requests. Try again later." });
  }),
});

interface UserRow {
  ID: string;
  EMAIL: string;
  PASSWORD_HASH: string;
  ROLE: "admin" | "user";
}

const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 12);

router.post("/register", limiter, asyncRoute(async (req, res) => {
  const parsed = credentials.safeParse(req.body);
  const ctx = { ip: req.ip, userAgent: req.get("user-agent") };
  if (!parsed.success) {
    await recordEvent({ ...ctx, action: "register", outcome: "failure" });
    res.status(400).json({ error: "Valid email and a password of at least 10 characters, at most 72 UTF-8 bytes, required" });
    return;
  }
  const { email, password } = parsed.data;
  const id = randomUUID();
  const role = "user";
  try {
    await query(
      `INSERT INTO users (id, email, password_hash, role) VALUES (:id, :email, :hash, :role)`,
      { id, email, hash: await bcrypt.hash(password, 12), role },
    );
  } catch (err) {
    if ((err as { errorNum?: number }).errorNum === 1) {
      await recordEvent({ ...ctx, email, action: "register", outcome: "failure" });
      res.status(409).json({ error: "Account already exists" });
      return;
    }
    throw err;
  }
  await recordEvent({ ...ctx, userId: id, email, action: "register", outcome: "success" });
  await issueSession(res, { sub: id });
  res.status(201).json({ id, email, role });
}));

router.post("/login", limiter, asyncRoute(async (req, res) => {
  const parsed = credentials.safeParse(req.body);
  const ctx = { ip: req.ip, userAgent: req.get("user-agent") };
  if (!parsed.success) {
    await recordEvent({ ...ctx, action: "login", outcome: "failure" });
    res.status(400).json({ error: "Invalid email or password" });
    return;
  }
  const { email, password } = parsed.data;
  const [user] = await query<UserRow>(`SELECT * FROM users WHERE email = :email`, { email });

  const ok = await bcrypt.compare(password, user?.PASSWORD_HASH ?? DUMMY_HASH);
  const decision = user ? await applyLoginAttempt(user.ID, ok) : "failure";
  if (decision === "blocked") {
    await recordEvent({ ...ctx, userId: user.ID, email, action: "login", outcome: "blocked" });
    res.status(423).json({ error: "Account temporarily locked. Try again later." });
    return;
  }

  if (!user || decision !== "success") {
    if (user && decision === "lockout") {
      await recordEvent({ ...ctx, userId: user.ID, email, action: "lockout", outcome: "blocked" });
    }
    await recordEvent({ ...ctx, userId: user?.ID, email, action: "login", outcome: "failure" });
    res.status(401).json({ error: "Invalid email or password" });
    return;
  }

  await recordEvent({ ...ctx, userId: user.ID, email, action: "login", outcome: "success" });
  await issueSession(res, { sub: user.ID });
  res.json({ id: user.ID, email: user.EMAIL, role: user.ROLE });
}));

router.post("/logout", requireAuth, asyncRoute(async (req, res) => {
  await revokeSession(req.user!.sub, req.user!.sessionId);
  disconnectSession(req.user!.sessionId);
  await recordEvent({
    userId: req.user!.sub,
    email: req.user!.email,
    action: "logout",
    outcome: "success",
    ip: req.ip,
    userAgent: req.get("user-agent"),
  });
  res.clearCookie(COOKIE, cookieOptions);
  res.status(204).end();
}));

router.get("/me", requireAuth, (req, res) => {
  const { sub, email, role } = req.user!;
  res.json({ id: sub, email, role });
});

export default router;
