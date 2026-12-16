import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildBugDraft, bugSourceFromCase } from "../../src/core/bugTemplate";
import { publishResults } from "../../src/jobs/publishResults";
import { selectCases } from "../../src/jobs/fetchCases";
import { writeCasesFile } from "../../src/core/store";
import { syncApprovals } from "../../src/jobs/syncApprovals";
import { parseEnabledCases } from "../../src/schema";
import type { AgentResultFields, BugDraft, BugLinkWrite, ExecutionRecord, IssueTracker, SheetStore, TestCase } from "../../src/types";

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function testCase(overrides: Partial<TestCase> = {}): TestCase {
  return {
    test_id: "TC001",
    name: "Get user",
    method: "GET",
    url_path: "/users/1",
    headers_json: "",
    body_json: "",
    expected_status: 200,
    expected_field: "data.id",
    expected_value: "1",
    priority: "High",
    enabled: true,
    ...overrides,
  };
}

function execution(overrides: Partial<ExecutionRecord> = {}): ExecutionRecord {
  return {
    result_key: "run-1:TC001",
    run_id: "run-1",
    test_id: "TC001",
    name: "Get user",
    method: "GET",
    url_path: "/users/1",
    executed_at: "2026-12-16T00:00:00.000Z",
    result: "FAIL",
    actual_status: "500",
    failure_reason: "status 500, expected 200",
    response_snippet: "{\"email\":\"ada@example.com\"}",
    ...overrides,
  };
}

describe("cases", () => {
  it("skips disabled rows and reports invalid enabled rows", () => {
    const parsed = parseEnabledCases([
      { test_id: "TC000", name: "off", method: "NOPE", url_path: "/x", expected_status: "200", enabled: "FALSE" },
      { test_id: "TC001", name: "on", method: "GET", url_path: "/health", expected_status: "200", enabled: "TRUE" },
      { test_id: "TC002", name: "", method: "GET", url_path: "/health", expected_status: "200", enabled: "yes" },
      { test_id: "TC001", name: "dup", method: "GET", url_path: "/health", expected_status: 200, enabled: true },
    ]);
    expect(parsed.cases.map((item) => item.test_id)).toEqual(["TC001"]);
    expect(parsed.errors.join("\n")).toContain("TC002");
    expect(parsed.errors.join("\n")).toContain("duplicate");
  });

  it("rejects a case whose URL leaves the allow list and writes valid cases", async () => {
    expect(() =>
      selectCases(
        [{ test_id: "TC001", name: "bad", method: "GET", url_path: "https://evil.example/x", expected_status: 200, enabled: "TRUE" }],
        "http://127.0.0.1:4010",
        ["127.0.0.1"],
      ),
    ).toThrow(/ALLOWED_HOSTS/);

    const dir = await mkdtemp(path.join(os.tmpdir(), "api-cases-"));
    dirs.push(dir);
    const casesPath = path.join(dir, "cases.json");
    await writeCasesFile([testCase()], casesPath);
    const written = JSON.parse(await readFile(casesPath, "utf8")) as TestCase[];
    expect(written[0]?.test_id).toBe("TC001");
  });
});

describe("publishResults", () => {
  it("upserts masked rows and does not alert on passes", async () => {
    const written: AgentResultFields[][] = [];
    const sent: string[] = [];
    const sheets: SheetStore = {
      async readTab() {
        return [];
      },
      async upsertResults(items) {
        written.push(items);
      },
      async saveBugLinks() {
        throw new Error("publish must not save bug links");
      },
    };
    await publishResults({
      executions: [execution({ result: "PASS", response_snippet: "{\"email\":\"ada@example.com\"}" })],
      sheetId: "sheet",
      sheets,
      slack: { async send(text) { sent.push(text); } },
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("No failures.");
    expect(sent[0]).not.toContain("ada@example.com");
    expect(written[0]?.[0]?.response_snippet).not.toContain("ada@example.com");
    expect(written[0]?.[0]).not.toHaveProperty("approval");
  });

  it("sends one Slack message per failure until the summary threshold", async () => {
    const sent: string[] = [];
    const sheets: SheetStore = {
      async readTab() {
        return [];
      },
      async upsertResults() {},
      async saveBugLinks() {},
    };
    const failures = Array.from({ length: 11 }, (_, index) => execution({ test_id: `TC${index}`, result_key: `run-1:TC${index}` }));
    await publishResults({ executions: failures, sheetId: "", sheets, slack: { async send(text) { sent.push(text); } } });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("FAIL 11");
    expect(sent[0]).toContain("1 more failures are in the Results sheet");
  });
});

describe("syncApprovals", () => {
  function row(overrides: Record<string, string> = {}): Record<string, string> {
    return {
      result_key: "run-1:TC001",
      run_id: "run-1",
      test_id: "TC001",
      approval: "YES",
      reviewer: "Ada",
      bug_key: "",
      actual_status: "500",
      failure_reason: "status 500, expected 200",
      response_snippet: "{\"email\":\"ada@example.com\"}",
      ...overrides,
    };
  }

  function harness(results: Record<string, string>[], open: { key: string; url: string } | null = null) {
    const created: BugDraft[] = [];
    const comments: string[] = [];
    const sent: string[] = [];
    const tracker: IssueTracker = {
      async searchOpenBug() {
        return open;
      },
      async comment(_key, text) {
        comments.push(text);
      },
      async createBug(draft) {
        created.push(draft);
        return { key: "QA-15", url: "https://example.atlassian.net/browse/QA-15" };
      },
    };
    return {
      created,
      comments,
      sent,
      tracker,
      sheets: {
        async saveBugLinks(items: BugLinkWrite[]) {
          for (const item of items) {
            const match = results.find((result) => result.result_key === item.result_key);
            if (!match) throw new Error("missing row");
            match.bug_key = item.bug_key;
            match.bug_url = item.bug_url;
          }
        },
      },
    };
  }

  it("creates one bug for an approved row and does not create a second", async () => {
    const results = [row()];
    const tool = harness(results);
    const first = await syncApprovals({
      results,
      cases: [testCase()],
      tracker: tool.tracker,
      sheets: tool.sheets,
      slack: { async send(text) { tool.sent.push(text); } },
      environment: "127.0.0.1:4010",
    });
    const second = await syncApprovals({
      results,
      cases: [testCase()],
      tracker: tool.tracker,
      sheets: tool.sheets,
      slack: { async send(text) { tool.sent.push(text); } },
      environment: "127.0.0.1:4010",
    });
    expect(first.errors).toEqual([]);
    expect(second.errors).toEqual([]);
    expect(tool.created).toHaveLength(1);
    expect(tool.created[0]?.description).not.toContain("ada@example.com");
    expect(tool.created[0]?.description).toContain("approved by Ada");
    expect(results[0]?.bug_key).toBe("QA-15");
    expect(tool.sent).toHaveLength(1);
  });

  it("comments on an open bug instead of creating another", async () => {
    const results = [row()];
    const tool = harness(results, { key: "QA-4", url: "https://example.atlassian.net/browse/QA-4" });
    await syncApprovals({
      results,
      cases: [testCase()],
      tracker: tool.tracker,
      sheets: tool.sheets,
      slack: { async send() {} },
      environment: "staging",
    });
    expect(tool.created).toHaveLength(0);
    expect(tool.comments).toHaveLength(1);
    expect(results[0]?.bug_key).toBe("QA-4");
  });

  it("does not create a bug without approval, a reviewer, or an empty bug key", async () => {
    const results = [
      row({ approval: "NO" }),
      row({ result_key: "run-1:TC002", test_id: "TC002", reviewer: "" }),
      row({ result_key: "run-1:TC003", test_id: "TC003", bug_key: "QA-1" }),
      row({ result_key: "run-1:TC004", test_id: "TC004", approval: "" }),
    ];
    const tool = harness(results);
    const outcome = await syncApprovals({
      results,
      cases: [testCase()],
      tracker: tool.tracker,
      sheets: tool.sheets,
      slack: { async send() {} },
      environment: "staging",
    });
    expect(outcome.runIds).toEqual([]);
    expect(tool.created).toHaveLength(0);
    expect(tool.comments).toHaveLength(0);
  });

  it("builds the bug from the test case and masks the snippet", () => {
    const draft = buildBugDraft(
      bugSourceFromCase(testCase(), row(), "127.0.0.1:4010"),
    );
    expect(draft.summary).toContain("[API] Get user");
    expect(draft.description).toContain("GET /users/1");
    expect(draft.description).toContain("data.id = 1");
    expect(draft.description).not.toContain("ada@example.com");
  });
});
