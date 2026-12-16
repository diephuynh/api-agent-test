import type { BugDraft, IssueTracker, LinkedBug } from "../types";
import { isRecord } from "../core/guards";
import { logDryRun } from "../core/log";
import { atlassianOrigin, basicAuth, requestJson } from "./http";

const TEST_ID_PATTERN = /^[A-Za-z0-9._-]+$/;
const PROJECT_KEY_PATTERN = /^[A-Z][A-Z0-9_]+$/;

export function buildOpenBugJql(projectKey: string, testId: string): string {
  if (!PROJECT_KEY_PATTERN.test(projectKey)) throw new Error("JIRA_PROJECT_KEY is invalid");
  if (!TEST_ID_PATTERN.test(testId)) throw new Error("test_id is invalid for a Jira search");
  return `project = ${projectKey} AND labels = "tc-${testId}" AND statusCategory != Done`;
}

export function textToAdf(text: string): Record<string, unknown> {
  return {
    type: "doc",
    version: 1,
    content: text.split("\n").map((line) => ({
      type: "paragraph",
      content: line.length > 0 ? [{ type: "text", text: line }] : [],
    })),
  };
}

export function parseSearchIssue(payload: unknown): { key: string } | null {
  if (!isRecord(payload) || !Array.isArray(payload.issues) || payload.issues.length === 0) return null;
  const first = payload.issues[0];
  if (!isRecord(first) || typeof first.key !== "string" || !first.key.trim()) return null;
  return { key: first.key };
}

export function createJiraClient(options: {
  site: string;
  email: string;
  apiToken: string;
  projectKey: string;
  dryRun: boolean;
  fetchImpl?: typeof fetch;
}): IssueTracker {
  const fetchImpl = options.fetchImpl ?? fetch;
  const configured = Boolean(options.site && options.email && options.apiToken && options.projectKey);
  const origin = configured ? atlassianOrigin(options.site) : "";
  const auth = configured ? basicAuth(options.email, options.apiToken) : "";

  async function call(path: string, init: RequestInit, label: string): Promise<unknown> {
    return requestJson(
      fetchImpl,
      `${origin}${path}`,
      {
        ...init,
        headers: {
          authorization: auth,
          accept: "application/json",
          "content-type": "application/json",
        },
      },
      label,
    );
  }

  return {
    async searchOpenBug(testId: string): Promise<LinkedBug | null> {
      const jql = buildOpenBugJql(options.projectKey || "QA", testId);
      if (!configured) return null;
      const payload = await call(
        "/rest/api/3/search/jql",
        { method: "POST", body: JSON.stringify({ jql, maxResults: 5, fields: ["key", "summary", "status"] }) },
        "Jira search",
      );
      const found = parseSearchIssue(payload);
      if (!found) return null;
      return { key: found.key, url: `${origin}/browse/${found.key}` };
    },

    async comment(key: string, text: string): Promise<void> {
      if (!TEST_ID_PATTERN.test(key) && !/^[A-Z][A-Z0-9_]+-\d+$/.test(key)) {
        throw new Error("Jira issue key is invalid");
      }
      if (options.dryRun) {
        logDryRun("jira", "comment", { key, body: text });
        return;
      }
      if (!configured) throw new Error("Jira is not configured");
      await call(`/rest/api/3/issue/${encodeURIComponent(key)}/comment`, { method: "POST", body: JSON.stringify({ body: textToAdf(text) }) }, "Jira comment");
    },

    async createBug(draft: BugDraft): Promise<LinkedBug> {
      buildOpenBugJql(options.projectKey || "QA", draft.testId);
      const labels = ["api-test-agent", `tc-${draft.testId}`];
      if (options.dryRun) {
        logDryRun("jira", "create", { ...draft, labels });
        return { key: "(not-created)", url: "(not-created)" };
      }
      if (!configured) throw new Error("Jira is not configured");
      const payload = await call(
        "/rest/api/3/issue",
        {
          method: "POST",
          body: JSON.stringify({
            fields: {
              project: { key: options.projectKey },
              summary: draft.summary,
              issuetype: { name: "Bug" },
              labels,
              description: textToAdf(draft.description),
            },
          }),
        },
        "Jira create",
      );
      if (!isRecord(payload) || typeof payload.key !== "string") throw new Error("Jira create returned no issue key");
      return { key: payload.key, url: `${origin}/browse/${payload.key}` };
    },
  };
}
