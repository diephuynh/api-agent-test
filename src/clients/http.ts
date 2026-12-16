export async function requestJson(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  label: string,
): Promise<unknown> {
  const response = await fetchImpl(url, {
    ...init,
    signal: init.signal ?? AbortSignal.timeout(30_000),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${label} failed with status ${response.status}`);
  if (!text.trim()) return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error(`${label} returned invalid JSON`);
  }
}

export function basicAuth(email: string, token: string): string {
  return `Basic ${Buffer.from(`${email}:${token}`, "utf8").toString("base64")}`;
}

export function atlassianOrigin(site: string): string {
  const withProtocol = /^https?:\/\//i.test(site) ? site : `https://${site}`;
  let url: URL;
  try {
    url = new URL(withProtocol);
  } catch {
    throw new Error("ATLASSIAN_SITE is not a valid host");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("ATLASSIAN_SITE must use http or https");
  }
  return url.origin;
}
