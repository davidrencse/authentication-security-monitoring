export interface User {
  id: string;
  email: string;
  role: "admin" | "user";
}

export interface SecurityEvent {
  id: string;
  email: string | null;
  action: string;
  outcome: "success" | "failure" | "blocked";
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

export interface Stats {
  logins24h: number;
  failures24h: number;
  alerts24h: number;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    ...init,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error ?? `Request failed (${res.status})`);
  }
  return res.status === 204 ? (undefined as T) : res.json();
}

export const api = {
  me: () => request<User>("/auth/me"),
  login: (email: string, password: string) =>
    request<User>("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) }),
  register: (email: string, password: string) =>
    request<User>("/auth/register", { method: "POST", body: JSON.stringify({ email, password }) }),
  logout: () => request<void>("/auth/logout", { method: "POST" }),
  events: () => request<SecurityEvent[]>("/monitor/events"),
  alerts: () => request<Alert[]>("/monitor/alerts"),
  stats: () => request<Stats>("/monitor/stats"),
};
