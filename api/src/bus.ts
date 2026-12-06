import type { Response } from "express";
import { activeSession } from "./session-store.js";

export interface StreamClient {
  userId: string;
  email: string;
  role: string;
  sessionId: string;
  expiresAt: number;
  res: Response;
}

export type StreamMessage =
  | { type: "event"; data: SecurityEvent }
  | { type: "alert"; data: Alert };

export interface SecurityEvent {
  id: string;
  userId: string | null;
  email: string | null;
  action: string;
  outcome: string;
  ip: string | null;
  createdAt: string;
}

export interface Alert {
  id: string;
  source: "datadog" | "wazuh";
  severity: string;
  title: string;
  email: string | null;
  ip: string | null;
  createdAt: string;
}

const clients = new Set<StreamClient>();

export function addClient(client: StreamClient): () => void {
  clients.add(client);
  const timer = setTimeout(() => { clients.delete(client); client.res.end(); }, Math.max(0, client.expiresAt - Date.now()));
  timer.unref();
  return () => { clearTimeout(timer); clients.delete(client); };
}

export function disconnectSession(sessionId: string): void {
  for (const client of clients) {
    if (client.sessionId === sessionId) { clients.delete(client); client.res.end(); }
  }
}

export function closeStreams(): void {
  for (const client of clients) client.res.end();
  clients.clear();
}

export function publish(msg: StreamMessage): void {
  const payload = `event: ${msg.type}\ndata: ${JSON.stringify(msg.data)}\n\n`;
  for (const c of clients) {
    if (c.res.destroyed || c.res.writableLength > 65536) { clients.delete(c); c.res.end(); continue; }
    if (c.expiresAt <= Date.now()) { clients.delete(c); c.res.end(); continue; }
    const own = msg.data.email?.toLowerCase() === c.email.toLowerCase();
    if (c.role === "admin" || own) c.res.write(payload);
  }
}

let checking = false;
setInterval(() => {
  if (checking) return;
  checking = true;
  void Promise.all([...clients].map(async client => {
    try {
      const user = await activeSession(client.userId, client.sessionId);
      if (!user || client.expiresAt <= Date.now()) {
        clients.delete(client); client.res.end(); return;
      }
      client.role = user.role;
      client.email = user.email;
      if (!client.res.destroyed) client.res.write(": ping\n\n");
    } catch {
      clients.delete(client); client.res.end();
    }
  })).finally(() => { checking = false; });
}, 25_000).unref();
