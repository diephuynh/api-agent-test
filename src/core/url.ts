export class UnsafeTargetError extends Error {
  constructor(hostname: string) {
    super(`Refusing to run: host "${hostname}" is not in ALLOWED_HOSTS`);
    this.name = "UnsafeTargetError";
  }
}

export function normalizeAllowedHost(entry: string): string {
  const trimmed = entry.trim().toLowerCase();
  if (!trimmed) return "";
  if (trimmed.includes("://")) {
    try {
      return new URL(trimmed).host;
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}

export function parseAllowedHosts(value: string): string[] {
  const hosts = value
    .split(",")
    .map((entry) => normalizeAllowedHost(entry))
    .filter((entry) => entry.length > 0);
  return [...new Set(hosts)];
}

export function hostAllowed(url: URL, allowedHosts: readonly string[]): boolean {
  const hostname = url.hostname.toLowerCase();
  const host = url.host.toLowerCase();
  return allowedHosts.some((entry) => entry === host || entry === hostname);
}

export function assertAllowedUrl(url: URL, allowedHosts: readonly string[]): void {
  if (url.username || url.password) {
    throw new Error("Refusing to run: URL must not include credentials");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Refusing to run: URL must use http or https");
  }
  if (!hostAllowed(url, allowedHosts)) {
    throw new UnsafeTargetError(url.host);
  }
}

export function parseBaseUrl(baseUrl: string, allowedHosts: readonly string[]): URL {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new Error("BASE_URL is not a valid URL");
  }
  assertAllowedUrl(url, allowedHosts);
  return url;
}

export function resolveRequestUrl(baseUrl: string, urlPath: string, allowedHosts: readonly string[]): string {
  let resolved: URL;
  try {
    resolved = new URL(urlPath, baseUrl);
  } catch {
    throw new Error("url_path is not a valid URL");
  }
  assertAllowedUrl(resolved, allowedHosts);
  return resolved.toString();
}
