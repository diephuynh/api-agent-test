import { describe, expect, it } from "vitest";
import { applyEnvText, createRunId, parseConfig } from "../../src/config";
import { classify, isRetryableMethod } from "../../src/core/classify";
import { evaluate, getByPath } from "../../src/core/evaluate";
import { isEligibleForBug } from "../../src/core/eligibility";
import { maskSecrets, maskText } from "../../src/core/mask";
import { buildReport, escapeHtml, renderReport } from "../../src/core/reportModel";
import { runSummaryMessage } from "../../src/core/slackMessages";
import { resolveRequestUrl } from "../../src/core/url";
import type { ExecutionRecord } from "../../src/types";

const baseEnv = {
  BASE_URL: "http://127.0.0.1:4010",
  ALLOWED_HOSTS: "127.0.0.1,localhost",
};

describe("config", () => {
  it("allows a host with any port when the hostname is listed", () => {
    const config = parseConfig(baseEnv);
    expect(config.dryRun).toBe(true);
    expect(config.environmentHost).toBe("127.0.0.1:4010");
    expect(config.allowedHosts).toContain("127.0.0.1");
  });

  it("refuses a host that is not allowed", () => {
    expect(() => parseConfig({ BASE_URL: "https://evil.example", ALLOWED_HOSTS: "127.0.0.1" })).toThrow(/ALLOWED_HOSTS/);
  });

  it("refuses credentials in BASE_URL", () => {
    expect(() => parseConfig({ BASE_URL: "http://user:secret@127.0.0.1:4010", ALLOWED_HOSTS: "127.0.0.1" })).toThrow(/credentials/);
  });

  it("defaults dry run to true and accepts false", () => {
    expect(parseConfig({ ...baseEnv, DRY_RUN: "false" }).dryRun).toBe(false);
    expect(() => parseConfig({ ...baseEnv, DRY_RUN: "yes" })).toThrow(/DRY_RUN/);
  });

  it("does not override existing environment values", () => {
    const env: NodeJS.ProcessEnv = { BASE_URL: "http://127.0.0.1:4010" };
    applyEnvText("BASE_URL=https://evil.example\nALLOWED_HOSTS=127.0.0.1\n# comment\n", env);
    expect(env.BASE_URL).toBe("http://127.0.0.1:4010");
    expect(env.ALLOWED_HOSTS).toBe("127.0.0.1");
  });

  it("builds a stable run id", () => {
    expect(createRunId(new Date("2026-12-16T11:08:09Z"))).toBe("run-20261216-110809");
  });
});

describe("url", () => {
  it("resolves a path against the allowed base URL", () => {
    expect(resolveRequestUrl("http://127.0.0.1:4010", "/users/1", ["127.0.0.1"])).toBe("http://127.0.0.1:4010/users/1");
  });

  it("refuses an absolute URL on another host", () => {
    expect(() => resolveRequestUrl("http://127.0.0.1:4010", "https://evil.example/users", ["127.0.0.1"])).toThrow(/ALLOWED_HOSTS/);
  });
});

describe("evaluate", () => {
  it("reads a dotted path through objects and arrays", () => {
    expect(getByPath({ data: [{ id: 1 }] }, "data.0.id")).toBe(1);
    expect(getByPath({ data: { id: 1 } }, "data.missing")).toBeUndefined();
  });

  it("passes when status and field match", () => {
    expect(evaluate({ status: 200, body: { data: { id: 1 } }, expectedStatus: 200, expectedField: "data.id", expectedValue: "1" }).ok).toBe(true);
  });

  it("reports status and field mismatches", () => {
    const result = evaluate({ status: 500, body: { data: { id: 2 } }, expectedStatus: 200, expectedField: "data.id", expectedValue: "1" });
    expect(result.ok).toBe(false);
    expect(result.reasons.join(" ")).toContain("status 500");
    expect(result.reasons.join(" ")).toContain("data.id");
  });
});

describe("classify", () => {
  it("maps attempt sequences to results", () => {
    expect(classify(["pass"])).toBe("PASS");
    expect(classify(["fail"])).toBe("FAIL");
    expect(classify(["error"])).toBe("ERROR");
    expect(classify(["fail", "pass"])).toBe("FLAKY");
    expect(classify(["error", "pass"])).toBe("FLAKY");
    expect(classify(["fail", "fail"])).toBe("FAIL");
    expect(classify(["error", "error"])).toBe("ERROR");
    expect(classify([])).toBe("ERROR");
  });

  it("retries only safe methods", () => {
    expect(isRetryableMethod("GET")).toBe(true);
    expect(isRetryableMethod("head")).toBe(true);
    expect(isRetryableMethod("OPTIONS")).toBe(true);
    expect(isRetryableMethod("POST")).toBe(false);
    expect(isRetryableMethod("DELETE")).toBe(false);
  });
});

describe("mask", () => {
  it("redacts sensitive keys, emails, phones, and bearer tokens", () => {
    const masked = maskSecrets({
      Authorization: "Bearer super-secret-token",
      data: { id: 1, email: "ada@example.com", phone: "+15551234567", note: "call 415-555-1212 or ada@example.com" },
      token: "another-token-value",
    });
    const text = JSON.stringify(masked);
    expect(text).not.toContain("super-secret-token");
    expect(text).not.toContain("ada@example.com");
    expect(text).not.toContain("+15551234567");
    expect(text).not.toContain("415-555-1212");
    expect(text).not.toContain("another-token-value");
    expect(text).toContain('"id":1');
  });

  it("redacts a known secret echoed in an ordinary field", () => {
    expect(maskText("trace super-secret-token", ["super-secret-token"])).not.toContain("super-secret-token");
  });

  it("leaves ordinary status text alone", () => {
    expect(maskText("status 200, expected 200")).toBe("status 200, expected 200");
  });
});

describe("eligibility", () => {
  it("requires YES, a reviewer, and an empty bug key", () => {
    const ready = { approval: " yes ", reviewer: "Ada", bug_key: " ", test_id: "TC001", result_key: "run:TC001" };
    expect(isEligibleForBug(ready)).toBe(true);
    expect(isEligibleForBug({ ...ready, approval: "NO" })).toBe(false);
    expect(isEligibleForBug({ ...ready, reviewer: "  " })).toBe(false);
    expect(isEligibleForBug({ ...ready, bug_key: "QA-1" })).toBe(false);
  });
});

describe("slack messages", () => {
  function failure(id: string): ExecutionRecord {
    return {
      result_key: `run:${id}`,
      run_id: "run",
      test_id: id,
      name: id,
      method: "GET",
      url_path: "/health",
      executed_at: "2026-12-16T00:00:00.000Z",
      result: "FAIL",
      actual_status: "500",
      failure_reason: "status 500, expected 200",
      response_snippet: "{}",
    };
  }

  it("sends one run summary, including a capped failure list", () => {
    const ten = runSummaryMessage(Array.from({ length: 10 }, (_, index) => failure(`TC${index}`)), "sheet");
    expect(ten).toContain("FAIL 10");
    expect(ten.match(/^- TC/gm)?.length).toBe(10);
    const eleven = runSummaryMessage(Array.from({ length: 11 }, (_, index) => failure(`TC${index}`)), "sheet");
    expect(eleven).toContain("FAIL 11");
    expect(eleven).toContain("1 more failures are in the Results sheet");
    expect(eleven.match(/^- TC/gm)?.length).toBe(10);
    const passed = runSummaryMessage([{ ...failure("TC1"), result: "PASS" }], "sheet");
    expect(passed).toContain(":white_check_mark:");
    expect(passed).toContain("No failures.");
    expect(passed).toContain("Pass rate: 100.0%");
  });
});

describe("report", () => {
  it("escapes failure text and links https bug urls", () => {
    const html = renderReport(
      buildReport({
        runId: "run-1",
        environment: "127.0.0.1:4010",
        generatedAt: "2026-12-16T00:00:00.000Z",
        rows: [
          {
            test_id: "TC001",
            name: "<b>",
            result: "FAIL",
            actual_status: "500",
            failure_reason: "<script>",
            bug_key: "QA-1",
            bug_url: "https://example.atlassian.net/browse/QA-1",
          },
          {
            test_id: "TC002",
            name: "ok",
            result: "PASS",
            actual_status: "200",
            failure_reason: "",
            bug_key: "",
            bug_url: "",
          },
        ],
      }),
    );
    expect(html).toContain("Pass rate: 50.0% (1/2 PASS)");
    expect(html).toContain(escapeHtml("<script>"));
    expect(html).not.toContain("<script>");
    expect(html).toContain('href="https://example.atlassian.net/browse/QA-1"');
  });
});
