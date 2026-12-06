import { readRequiredSecret } from "./config-secrets.js";
import { isIP } from "node:net";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required env var ${name}`);
  return value;
}

const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid PORT");
const allowedOrigins = (process.env.ALLOWED_ORIGINS ?? "").split(",").map(value => value.trim()).filter(Boolean);
for (const origin of allowedOrigins) {
  const url = new URL(origin);
  if (url.origin !== origin || (url.protocol !== "https:" && process.env.NODE_ENV === "production")) {
    throw new Error("ALLOWED_ORIGINS must contain HTTPS origins without paths in production");
  }
}
const proxySetting = process.env.TRUST_PROXY ?? "false";
const trustedProxies = proxySetting === "false" ? [] : proxySetting.split(",").map(value => value.trim());
for (const range of trustedProxies) {
  if (["loopback", "linklocal", "uniquelocal"].includes(range)) continue;
  const [address, prefix, extra] = range.split("/");
  const family = isIP(address);
  if (!family || extra !== undefined || (prefix !== undefined && (!/^\d+$/.test(prefix) || Number(prefix) > (family === 4 ? 32 : 128)))) {
    throw new Error("TRUST_PROXY must contain explicit proxy IP ranges");
  }
}

export const config = {
  port,
  isProd: process.env.NODE_ENV === "production",
  jwtSecret: readRequiredSecret("JWT_SECRET", process.env, 32),
  datadogWebhookSecret: readRequiredSecret("DATADOG_WEBHOOK_SECRET", process.env, 32),
  wazuhWebhookSecret: readRequiredSecret("WAZUH_WEBHOOK_SECRET", process.env, 32),
  trustedProxies,
  allowedOrigins,
  logFile: process.env.SECURITY_LOG_FILE ?? "/var/log/sentinel/auth.log",
  oracle: {
    user: required("ORACLE_USER"),
    password: readRequiredSecret("ORACLE_PASSWORD"),
    connectString: required("ORACLE_CONNECT_STRING"),
  },
  lockout: { maxFailures: 5, minutes: 15 },
};
