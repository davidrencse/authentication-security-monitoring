import { z } from "zod";
import { sanitizeText } from "./sanitization.js";

const title = z.string().min(1).max(2000).transform(value => sanitizeText(value, 400).trim()).pipe(z.string().min(1));
const email = z.email().max(320).transform(value => value.toLowerCase()).nullish();
const ip = z.union([z.ipv4(), z.ipv6()]).nullish();
const identifier = z.union([z.string().regex(/^[A-Za-z0-9_.:/-]{1,128}$/), z.number().int().nonnegative()]).transform(String).optional();
const priority = z.enum(["P1", "P2", "P3", "P4", "P5"]);
const severity = z.enum(["informational", "info", "low", "medium", "high", "critical"]);
const priorities = { P1: "critical", P2: "high", P3: "medium", P4: "low", P5: "informational" } as const;

const datadog = z.object({
  title, email, ip,
  severity: z.union([severity, priority]).optional(),
  priority: priority.optional(),
  id: identifier,
  monitor_id: identifier,
  status: z.string().max(64).optional(),
});

const wazuh = z.object({
  id: identifier,
  rule: z.object({ id: identifier, level: z.number().int().min(0).max(16), description: title }),
  data: z.object({
    usr: z.object({ email }).optional(),
    network: z.object({ client: z.object({ ip }).optional() }).optional(),
    srcip: ip,
  }).optional(),
});

export function normalizeDatadog(input: unknown) {
  const parsed = datadog.safeParse(input);
  if (!parsed.success) return null;
  const value = parsed.data;
  const selected = value.severity ?? value.priority ?? "medium";
  const normalized = selected in priorities ? priorities[selected as keyof typeof priorities] : selected === "info" ? "informational" : selected;
  return {
    source: "datadog" as const, severity: normalized, title: value.title, email: value.email ?? null, ip: value.ip ?? null,
    metadata: { providerAlertId: value.id, monitorId: value.monitor_id },
  };
}

export function normalizeWazuh(input: unknown) {
  const parsed = wazuh.safeParse(input);
  if (!parsed.success) return null;
  const value = parsed.data;
  const level = value.rule.level;
  return {
    source: "wazuh" as const,
    severity: level >= 12 ? "critical" : level >= 10 ? "high" : level >= 7 ? "medium" : level >= 3 ? "low" : "informational",
    title: value.rule.description, email: value.data?.usr?.email ?? null,
    ip: value.data?.network?.client?.ip ?? value.data?.srcip ?? null,
    metadata: { providerAlertId: value.id, ruleId: value.rule.id, level },
  };
}
