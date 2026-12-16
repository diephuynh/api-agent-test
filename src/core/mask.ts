const SENSITIVE_FRAGMENTS = [
  "authorization",
  "cookie",
  "token",
  "apikey",
  "secret",
  "password",
  "passwd",
  "email",
  "phone",
  "mobile",
];

export function isSensitiveKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, "");
  return SENSITIVE_FRAGMENTS.some((fragment) => normalized.includes(fragment));
}

export function maskText(text: string, secrets: readonly string[] = []): string {
  let masked = text
    .replace(/\/\/[^/\s:@]+:[^/\s@]+@/g, "//[redacted]@")
    .replace(/(authorization|proxy-authorization|cookie|set-cookie)\s*[:=]\s*[^,\n]+/gi, "$1: [redacted]")
    .replace(/bearer\s+[a-z0-9\-._~+/]+=*/gi, "Bearer [redacted]")
    .replace(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, "[redacted-jwt]")
    .replace(/([?&](?:access_token|refresh_token|id_token|token|api_key|apikey|key)=)[^&\s]+/gi, "$1[redacted]")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted-email]")
    .replace(/\+\d{10,15}\b/g, "[redacted-phone]")
    .replace(/\(\d{3}\)\s*\d{3}[-.\s]\d{4}/g, "[redacted-phone]")
    .replace(/\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b/g, "[redacted-phone]");

  for (const secret of secrets) {
    if (secret.trim().length < 4) continue;
    masked = masked.split(secret).join("[redacted]");
  }
  return masked;
}

export function maskSecrets(value: unknown, secrets: readonly string[] = [], depth = 0): unknown {
  if (depth > 20) return "[redacted]";
  if (typeof value === "string") return maskText(value, secrets);
  if (typeof value === "number" || typeof value === "boolean" || value === null || value === undefined) {
    return value;
  }
  if (Array.isArray(value)) return value.map((item) => maskSecrets(item, secrets, depth + 1));
  if (typeof value === "object") {
    const output: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value)) {
      output[key] = isSensitiveKey(key) ? "[redacted]" : maskSecrets(nested, secrets, depth + 1);
    }
    return output;
  }
  return maskText(String(value), secrets);
}
