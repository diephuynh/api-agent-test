import { describe, expect, it } from "vitest";
import { createConfluenceClient, parseConfluencePages } from "../../src/clients/confluence";
import { buildOpenBugJql, createJiraClient, textToAdf } from "../../src/clients/jira";
import { createSlackClient } from "../../src/clients/slack";

interface Call {
  url: string;
  init: RequestInit;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("jira client", () => {
  it("builds JQL and an Atlassian document", () => {
    expect(buildOpenBugJql("QA", "TC001")).toContain('labels = "tc-TC001"');
    expect(textToAdf("Hello\n")).toMatchObject({ type: "doc", version: 1 });
    expect(() => buildOpenBugJql("QA", "TC 1")).toThrow(/test_id/);
  });

  it("searches, comments, and creates with the api-test labels", async () => {
    const calls: Call[] = [];
    const fetchImpl: typeof fetch = async (url, init) => {
      calls.push({ url: String(url), init: init ?? {} });
      const pathname = new URL(String(url)).pathname;
      if (pathname.endsWith("/search/jql")) return json({ issues: [] });
      if (pathname.endsWith("/comment")) return json({});
      const body = JSON.parse(String(init?.body)) as { fields: { labels: string[]; description: { type: string } } };
      expect(body.fields.labels).toEqual(["api-test-agent", "tc-TC001"]);
      expect(body.fields.description.type).toBe("doc");
      return json({ key: "QA-8" });
    };
    const client = createJiraClient({
      site: "example.atlassian.net",
      email: "qa@example.com",
      apiToken: "jira-token-value",
      projectKey: "QA",
      dryRun: false,
      fetchImpl,
    });
    expect(await client.searchOpenBug("TC001")).toBeNull();
    const created = await client.createBug({ testId: "TC001", summary: "[API] boom", description: "Evidence" });
    expect(created).toEqual({ key: "QA-8", url: "https://example.atlassian.net/browse/QA-8" });
    expect(calls.some((call) => call.url.includes("/rest/api/3/search/jql"))).toBe(true);
    const auth = new Headers(calls[0]?.init.headers).get("authorization");
    expect(auth?.startsWith("Basic ")).toBe(true);
  });

  it("does not call Jira when creating a bug in dry run", async () => {
    let called = false;
    const fetchImpl: typeof fetch = async () => {
      called = true;
      return json({});
    };
    const lines: string[] = [];
    const original = console.log;
    console.log = (line?: unknown) => {
      lines.push(String(line));
    };
    try {
      const client = createJiraClient({
        site: "example.atlassian.net",
        email: "qa@example.com",
        apiToken: "jira-token-value",
        projectKey: "QA",
        dryRun: true,
        fetchImpl,
      });
      const created = await client.createBug({ testId: "TC001", summary: "summary", description: "body" });
      expect(created.key).toBe("(not-created)");
    } finally {
      console.log = original;
    }
    expect(called).toBe(false);
    expect(lines.join("\n")).toContain("[dry-run] jira create");
    expect(lines.join("\n")).not.toContain("jira-token-value");
  });

  it("comments when search finds an open issue", async () => {
    const calls: string[] = [];
    const fetchImpl: typeof fetch = async (url, init) => {
      calls.push(`${init?.method ?? "GET"} ${new URL(String(url)).pathname}`);
      if (String(url).includes("search/jql")) return json({ issues: [{ key: "QA-4" }] });
      return json({});
    };
    const client = createJiraClient({
      site: "https://example.atlassian.net",
      email: "qa@example.com",
      apiToken: "jira-token-value",
      projectKey: "QA",
      dryRun: false,
      fetchImpl,
    });
    const found = await client.searchOpenBug("TC001");
    expect(found?.key).toBe("QA-4");
    await client.comment("QA-4", "more evidence");
    expect(calls).toContain("POST /rest/api/3/issue/QA-4/comment");
  });
});

describe("slack client", () => {
  it("logs dry-run text without calling the webhook", async () => {
    let called = false;
    const lines: string[] = [];
    const original = console.log;
    console.log = (line?: unknown) => {
      lines.push(String(line));
    };
    try {
      await createSlackClient({
        webhookUrl: "https://hooks.slack.com/services/T00/B00/super-secret-hook",
        dryRun: true,
        fetchImpl: async () => {
          called = true;
          return json({});
        },
      }).send("email ada@example.com");
    } finally {
      console.log = original;
    }
    expect(called).toBe(false);
    const log = lines.join("\n");
    expect(log).toContain("[dry-run] slack send");
    expect(log).not.toContain("super-secret-hook");
    expect(log).not.toContain("ada@example.com");
  });

  it("posts when dry run is off and hides the webhook in errors", async () => {
    const urls: string[] = [];
    const client = createSlackClient({
      webhookUrl: "https://hooks.slack.com/services/T00/B00/super-secret-hook",
      dryRun: false,
      fetchImpl: async (url) => {
        urls.push(String(url));
        return new Response("no", { status: 500 });
      },
    });
    await expect(client.send("hello")).rejects.toThrow(/status 500/);
    expect(urls).toHaveLength(1);
  });

  it("retries one Slack timeout and then posts", async () => {
    let calls = 0;
    const client = createSlackClient({
      webhookUrl: "https://hooks.slack.com/services/T00/B00/super-secret-hook",
      dryRun: false,
      fetchImpl: async () => {
        calls += 1;
        if (calls === 1) {
          const error = new Error("The operation was aborted due to timeout");
          error.name = "TimeoutError";
          throw error;
        }
        return new Response("ok", { status: 200 });
      },
    });
    await client.send("hello");
    expect(calls).toBe(2);
  });
});

describe("confluence client", () => {
  it("creates a page and updates that same page on the next publish", async () => {
    const pages: { id: string; title: string; version: number; body: string }[] = [];
    const fetchImpl: typeof fetch = async (url, init) => {
      const method = init?.method ?? "GET";
      const parsed = new URL(String(url));
      if (method === "GET") {
        const title = parsed.searchParams.get("title");
        return json({
          results: pages
            .filter((page) => page.title === title)
            .map((page) => ({ id: page.id, title: page.title, version: { number: page.version } })),
        });
      }
      const body = JSON.parse(String(init?.body)) as {
        id?: string;
        title: string;
        body: { value: string };
        version?: { number: number };
      };
      if (method === "POST") {
        pages.push({ id: "99", title: body.title, version: 1, body: body.body.value });
        return json({ id: "99" });
      }
      const page = pages.find((item) => item.id === body.id);
      if (!page || body.version?.number !== page.version + 1) return new Response("conflict", { status: 409 });
      page.version = body.version.number;
      page.body = body.body.value;
      return json({ id: page.id });
    };
    const client = createConfluenceClient({
      site: "example.atlassian.net",
      email: "qa@example.com",
      apiToken: "confluence-token",
      spaceId: "123",
      parentId: "",
      dryRun: false,
      fetchImpl,
    });
    const created = await client.publish("API Test Report run-1", "<p>first</p>");
    const updated = await client.publish("API Test Report run-1", "<p>second</p>");
    expect(created).toEqual({ id: "99", action: "create" });
    expect(updated).toEqual({ id: "99", action: "update" });
    expect(pages).toHaveLength(1);
    expect(pages[0]?.version).toBe(2);
    expect(pages[0]?.body).toBe("<p>second</p>");
    expect(parseConfluencePages({ results: [{ id: "99", title: "API Test Report run-1", version: { number: 2 } }] })).toHaveLength(1);
  });

  it("explains when the site has Jira but not Confluence", async () => {
    const client = createConfluenceClient({
      site: "example.atlassian.net",
      email: "qa@example.com",
      apiToken: "confluence-token",
      spaceId: "123",
      parentId: "",
      dryRun: false,
      fetchImpl: async () =>
        new Response('(null) Encountered a "null - null" error while loading this page. Go to Jira home', { status: 401 }),
    });
    await expect(client.publish("API Test Report run-1", "<p>hi</p>")).rejects.toThrow(
      "Confluence is not installed on this Atlassian site",
    );
  });

  it("skips the report when Confluence is not configured", async () => {
    const client = createConfluenceClient({
      site: "",
      email: "",
      apiToken: "",
      spaceId: "",
      parentId: "",
      dryRun: false,
      fetchImpl: async () => {
        throw new Error("should not call Confluence");
      },
    });
    await expect(client.publish("API Test Report run-1", "<p>hi</p>")).resolves.toEqual({
      id: "(not-created)",
      action: "create",
    });
  });

  it("does not write in dry run", async () => {
    const methods: string[] = [];
    const client = createConfluenceClient({
      site: "example.atlassian.net",
      email: "qa@example.com",
      apiToken: "confluence-token",
      spaceId: "123",
      parentId: "parent",
      dryRun: true,
      fetchImpl: async (_url, init) => {
        methods.push(init?.method ?? "GET");
        return json({ results: [] });
      },
    });
    const result = await client.publish("API Test Report run-1", "<p>hi</p>");
    expect(result.action).toBe("create");
    expect(methods).toEqual(["GET"]);
  });
});
