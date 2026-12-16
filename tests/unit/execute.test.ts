import { describe, expect, it } from "vitest";
import { executeCase, type HttpCall, type HttpResult, type Transport } from "../../src/core/execute";
import type { TestCase } from "../../src/types";

const options = {
  runId: "run-1",
  baseUrl: "http://127.0.0.1:4010",
  allowedHosts: ["127.0.0.1"],
  apiToken: "",
  retryDelayMs: 0,
  sleep: async () => {},
  now: () => new Date("2026-12-16T00:00:00.000Z"),
};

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

function scripted(results: HttpResult[]): { transport: Transport; calls: HttpCall[] } {
  const calls: HttpCall[] = [];
  const queue = [...results];
  return {
    calls,
    transport: async (call) => {
      calls.push(call);
      const next = queue.shift();
      if (!next) throw new Error("unexpected request");
      return next;
    },
  };
}

describe("executeCase", () => {
  it("passes on the first attempt without retrying", async () => {
    const script = scripted([{ okTransport: true, status: 200, body: { data: { id: 1 } } }]);
    const record = await executeCase(testCase(), script.transport, options);
    expect(record.result).toBe("PASS");
    expect(record.failure_reason).toBe("");
    expect(script.calls).toHaveLength(1);
    expect(record.result_key).toBe("run-1:TC001");
  });

  it("marks a safe method that passes on the second attempt as flaky", async () => {
    const script = scripted([
      { okTransport: true, status: 500, body: {} },
      { okTransport: true, status: 200, body: { data: { id: 1 } } },
    ]);
    const record = await executeCase(testCase(), script.transport, options);
    expect(record.result).toBe("FLAKY");
    expect(record.failure_reason).toBe("passed on retry");
    expect(script.calls).toHaveLength(2);
  });

  it("does not retry POST", async () => {
    const script = scripted([{ okTransport: true, status: 500, body: { error: "nope" } }]);
    const record = await executeCase(testCase({ method: "POST", expected_status: 201 }), script.transport, options);
    expect(record.result).toBe("FAIL");
    expect(script.calls).toHaveLength(1);
  });

  it("records a transport failure as ERROR", async () => {
    const script = scripted([
      { okTransport: false, errorMessage: "connect ECONNREFUSED" },
      { okTransport: false, errorMessage: "connect ECONNREFUSED" },
    ]);
    const record = await executeCase(testCase(), script.transport, options);
    expect(record.result).toBe("ERROR");
    expect(record.actual_status).toBe("");
    expect(script.calls).toHaveLength(2);
  });

  it("masks tokens and emails in the saved snippet and still sends the token", async () => {
    const script = scripted([
      {
        okTransport: true,
        status: 200,
        body: { data: { id: 1, email: "ada@example.com", token: "another-token-value", trace: "super-secret-token" } },
      },
    ]);
    const record = await executeCase(testCase(), script.transport, { ...options, apiToken: "super-secret-token" });
    expect(script.calls[0]?.headers.Authorization).toBe("Bearer super-secret-token");
    const saved = JSON.stringify(record);
    expect(saved).not.toContain("super-secret-token");
    expect(saved).not.toContain("ada@example.com");
    expect(saved).not.toContain("another-token-value");
    expect(record.result).toBe("PASS");
  });

  it("refuses a case that targets a host outside the allow list", async () => {
    const script = scripted([]);
    await expect(
      executeCase(testCase({ url_path: "https://evil.example/users" }), script.transport, options),
    ).rejects.toThrow(/ALLOWED_HOSTS/);
    expect(script.calls).toHaveLength(0);
  });
});
