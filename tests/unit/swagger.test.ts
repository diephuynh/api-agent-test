import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { describe, expect, it } from "vitest";
import { executeCase, parseBody, type Transport } from "../../src/core/execute";
import { startSampleServer } from "../../src/sample/server";
import { parseEnabledCases } from "../../src/schema";
import { importOpenApi } from "../../src/swagger/importOpenApi";

describe("importOpenApi", () => {
  it("builds the sample cases from the OpenAPI document", () => {
    const doc: unknown = parse(readFileSync("sample/openapi.yaml", "utf8"));
    const imported = importOpenApi(doc);
    const committed: unknown = JSON.parse(readFileSync("sample/cases.json", "utf8"));
    expect(imported.warnings).toEqual([]);
    expect(imported.cases).toEqual(committed);
  });

  it("imports a Swagger 2 path parameter and body example", () => {
    const imported = importOpenApi({
      swagger: "2.0",
      paths: {
        "/widgets/{id}": {
          parameters: [{ name: "id", in: "path", type: "string", example: "abc" }],
          post: {
            summary: "Create widget",
            parameters: [{ name: "body", in: "body", schema: { example: { name: "Widget" } } }],
            responses: {
              "201": {
                description: "created",
                examples: { "application/json": { data: { id: "abc" } } },
              },
            },
          },
        },
      },
    });
    expect(imported.cases).toHaveLength(1);
    expect(imported.cases[0]).toMatchObject({
      method: "POST",
      url_path: "/widgets/abc",
      expected_status: 201,
      expected_field: "data.id",
      expected_value: "abc",
      body_json: "{\"name\":\"Widget\"}",
    });
  });
});

describe("sample API", () => {
  it("passes every sample case and masks personal data in the saved snippet", async () => {
    const server = await startSampleServer(0);
    try {
      const parsed = parseEnabledCases(JSON.parse(readFileSync("sample/cases.json", "utf8")) as unknown[]);
      expect(parsed.errors).toEqual([]);
      const transport: Transport = async (call) => {
        const response = await fetch(call.url, {
          method: call.method,
          headers: call.headers,
          body: call.body,
          signal: AbortSignal.timeout(call.timeoutMs),
        });
        return { okTransport: true, status: response.status, body: parseBody(await response.text()) };
      };
      for (const testCase of parsed.cases) {
        const record = await executeCase(testCase, transport, {
          runId: "run-sample",
          baseUrl: server.url,
          allowedHosts: ["127.0.0.1"],
          apiToken: "",
          retryDelayMs: 0,
        });
        expect(record.result, `${testCase.test_id} ${record.failure_reason}`).toBe("PASS");
      }
      const user = await executeCase(parsed.cases[1]!, transport, {
        runId: "run-sample",
        baseUrl: server.url,
        allowedHosts: ["127.0.0.1"],
        apiToken: "",
        retryDelayMs: 0,
      });
      expect(user.response_snippet).not.toContain("ada@example.com");
      expect(user.response_snippet).not.toContain("+15551234567");
      expect(user.response_snippet).not.toContain("super-secret-token");
    } finally {
      await server.close();
    }
  });
});
