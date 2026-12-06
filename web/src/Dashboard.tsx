import { useEffect, useState } from "react";
import { api, type Alert, type SecurityEvent, type Stats, type User } from "./api";

const time = (iso: string) => new Date(iso).toLocaleString();

export function Dashboard({ user, onSignedOut }: { user: User; onSignedOut: () => void }) {
  const [events, setEvents] = useState<SecurityEvent[]>([]);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [live, setLive] = useState(false);
  const [toast, setToast] = useState<Alert | null>(null);

  useEffect(() => {
    api.events().then(setEvents);
    api.alerts().then(setAlerts);
    api.stats().then(setStats);

    // Alerts from Datadog / Wazuh come back to the client through this stream
    const es = new EventSource("/api/monitor/stream");
    es.onopen = () => setLive(true);
    es.onerror = () => setLive(false);
    es.addEventListener("event", (m) => {
      const ev: SecurityEvent = JSON.parse(m.data);
      setEvents((prev) => [ev, ...prev].slice(0, 100));
    });
    es.addEventListener("alert", (m) => {
      const a: Alert = JSON.parse(m.data);
      setAlerts((prev) => [a, ...prev].slice(0, 100));
      setToast(a);
      api.stats().then(setStats);
    });
    return () => es.close();
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 8000);
    return () => clearTimeout(t);
  }, [toast]);

  async function logout() {
    await api.logout().catch(() => {});
    onSignedOut();
  }

  return (
    <div className="page">
      <header>
        <h1>Sentinel</h1>
        <span className={`pill ${live ? "ok" : "bad"}`}>{live ? "Live" : "Reconnecting"}</span>
        <span className="spacer" />
        <span className="muted">{user.email} · {user.role}</span>
        <button onClick={logout}>Sign out</button>
      </header>

      {toast && (
        <div className={`toast sev-${toast.severity}`} role="status">
          <strong>{toast.source.toUpperCase()}</strong> {toast.title}
        </div>
      )}

      <section className="stats">
        <Stat label="Sign-ins (24h)" value={stats?.logins24h} />
        <Stat label="Failed / blocked (24h)" value={stats?.failures24h} />
        <Stat label="Alerts (24h)" value={stats?.alerts24h} />
      </section>

      <section className="grid">
        <div className="card">
          <h2>Alerts from Datadog &amp; Wazuh</h2>
          {alerts.length === 0 ? <p className="muted">No alerts yet.</p> : (
            <table>
              <thead><tr><th>Time</th><th>Source</th><th>Severity</th><th>Title</th><th>IP</th></tr></thead>
              <tbody>
                {alerts.map((a) => (
                  <tr key={a.id}>
                    <td>{time(a.createdAt)}</td>
                    <td>{a.source}</td>
                    <td><span className={`pill sev-${a.severity}`}>{a.severity}</span></td>
                    <td>{a.title}</td>
                    <td>{a.ip ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="card">
          <h2>{user.role === "admin" ? "All sign-in activity" : "Your sign-in activity"}</h2>
          {events.length === 0 ? <p className="muted">No activity yet.</p> : (
            <table>
              <thead><tr><th>Time</th><th>User</th><th>Action</th><th>Result</th><th>IP</th></tr></thead>
              <tbody>
                {events.map((e) => (
                  <tr key={e.id}>
                    <td>{time(e.createdAt)}</td>
                    <td>{e.email ?? "—"}</td>
                    <td>{e.action}</td>
                    <td><span className={`pill ${e.outcome === "success" ? "ok" : "bad"}`}>{e.outcome}</span></td>
                    <td>{e.ip ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </div>
  );
}

function Stat({ label, value }: { label: string; value?: number }) {
  return (
    <div className="card stat">
      <div className="muted">{label}</div>
      <div className="stat-value">{value ?? "–"}</div>
    </div>
  );
}
