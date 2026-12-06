export function sanitizeText(value: string, maxBytes: number): string {
  const cleaned = value
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]")
    .replace(/\beyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[REDACTED]")
    .replace(/\b((?:password|passwd|pwd|token|secret|api[_-]?key|authorization|cookie)\s*["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s;,]+)/gi, "$1[REDACTED]");
  let size = 0;
  let result = "";
  for (const character of cleaned) {
    size += Buffer.byteLength(character, "utf8");
    if (size > maxBytes) break;
    result += character;
  }
  return result;
}

export function safeErrorCode(error: unknown): string | undefined {
  const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
  return typeof code === "string" && /^[A-Z0-9_-]{1,40}$/.test(code) ? code : undefined;
}
