import type { PagePublisher } from "../types";
import { isRecord } from "../core/guards";
import { logDryRun } from "../core/log";
import { atlassianOrigin, basicAuth, isTimeoutError, withTimeoutRetry } from "./http";

interface PageHit {
  id: string;
  title: string;
  version: number;
}

export function parseConfluencePages(payload: unknown): PageHit[] {
  if (!isRecord(payload) || !Array.isArray(payload.results)) return [];
  const pages: PageHit[] = [];
  for (const item of payload.results) {
    if (!isRecord(item) || typeof item.id !== "string" || typeof item.title !== "string") continue;
    const version = isRecord(item.version) && typeof item.version.number === "number" ? item.version.number : 1;
    pages.push({ id: item.id, title: item.title, version });
  }
  return pages;
}

export function createConfluenceClient(options: {
  site: string;
  email: string;
  apiToken: string;
  spaceId: string;
  parentId: string;
  dryRun: boolean;
  fetchImpl?: typeof fetch;
}): PagePublisher {
  const fetchImpl = options.fetchImpl ?? fetch;
  const configured = Boolean(options.site && options.email && options.apiToken && options.spaceId);
  const origin = configured ? atlassianOrigin(options.site) : "";
  const auth = configured ? basicAuth(options.email, options.apiToken) : "";

  async function call(path: string, init: RequestInit, label: string): Promise<unknown> {
    return withTimeoutRetry(label, async () => {
      let response: Response;
      try {
        response = await fetchImpl(`${origin}${path}`, {
          ...init,
          headers: {
            authorization: auth,
            accept: "application/json",
            "content-type": "application/json",
          },
          signal: init.signal ?? AbortSignal.timeout(30_000),
        });
      } catch (error) {
        if (isTimeoutError(error)) throw new Error(`${label} timed out`);
        throw error;
      }
      const text = await response.text();
      if (!response.ok) {
        if (text.includes("Go to Jira home")) {
          throw new Error(
            "Confluence is not installed on this Atlassian site. Add the Confluence app to the existing site, then set CONFLUENCE_SPACE_ID and CONFLUENCE_PARENT_ID from that space.",
          );
        }
        throw new Error(`${label} failed with status ${response.status}`);
      }
      if (!text.trim()) return {};
      try {
        return JSON.parse(text) as unknown;
      } catch {
        throw new Error(`${label} returned invalid JSON`);
      }
    });
  }

  async function findByTitle(title: string): Promise<PageHit | null> {
    const query = new URLSearchParams({
      "space-id": options.spaceId,
      title,
      limit: "10",
      status: "current",
    });
    const payload = await call(`/wiki/api/v2/pages?${query.toString()}`, { method: "GET" }, "Confluence search");
    return parseConfluencePages(payload).find((page) => page.title === title) ?? null;
  }

  return {
    async publish(title, storageHtml): Promise<{ id: string; action: "create" | "update" }> {
      if (!configured) {
        if (options.dryRun) {
          logDryRun("confluence", "create", { title, bytes: storageHtml.length });
          return { id: "(not-created)", action: "create" };
        }
        console.log("Confluence is not configured; report skipped");
        return { id: "(not-created)", action: "create" };
      }
      const existing = await findByTitle(title);
      if (options.dryRun) {
        logDryRun("confluence", existing ? "update" : "create", { title, pageId: existing?.id ?? "(new)" });
        return { id: existing?.id ?? "(not-created)", action: existing ? "update" : "create" };
      }
      if (existing) {
        await call(
          `/wiki/api/v2/pages/${encodeURIComponent(existing.id)}`,
          {
            method: "PUT",
            body: JSON.stringify({
              id: existing.id,
              status: "current",
              title,
              spaceId: options.spaceId,
              body: { representation: "storage", value: storageHtml },
              version: { number: existing.version + 1, message: "Update API test report" },
            }),
          },
          "Confluence update",
        );
        return { id: existing.id, action: "update" };
      }
      const created = await call(
        "/wiki/api/v2/pages",
        {
          method: "POST",
          body: JSON.stringify({
            spaceId: options.spaceId,
            status: "current",
            title,
            ...(options.parentId ? { parentId: options.parentId } : {}),
            body: { representation: "storage", value: storageHtml },
          }),
        },
        "Confluence create",
      );
      if (!isRecord(created) || typeof created.id !== "string") throw new Error("Confluence create returned no page id");
      return { id: created.id, action: "create" };
    },
  };
}
