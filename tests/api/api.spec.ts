import { existsSync, readFileSync } from "node:fs";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { loadConfig } from "../../src/config";
import { executeCase, parseBody, type Transport } from "../../src/core/execute";
import { writeExecution } from "../../src/core/store";
import { CASES_PATH } from "../../src/paths";
import { parseEnabledCases } from "../../src/schema";

function readPreparedCases() {
  if (!existsSync(CASES_PATH)) {
    throw new Error("Missing .tmp/cases.json. Run npm run test:api.");
  }
  const parsed: unknown = JSON.parse(readFileSync(CASES_PATH, "utf8"));
  if (!Array.isArray(parsed)) throw new Error(".tmp/cases.json must contain a JSON array");
  const { cases, errors } = parseEnabledCases(parsed);
  if (errors.length > 0) throw new Error(errors.join("\n"));
  return cases;
}

function bind(request: APIRequestContext): Transport {
  return async (call) => {
    try {
      const response = await request.fetch(call.url, {
        method: call.method,
        headers: call.headers,
        data: call.body,
        timeout: call.timeoutMs,
        failOnStatusCode: false,
      });
      return { okTransport: true, status: response.status(), body: parseBody(await response.text()) };
    } catch (error) {
      return { okTransport: false, errorMessage: error instanceof Error ? error.message : "request failed" };
    }
  };
}

const config = loadConfig();
if (!config.runId) throw new Error("RUN_ID is not set. Run npm run test:api.");
const runId = config.runId;
const cases = readPreparedCases();

if (cases.length === 0) {
  test("no enabled test cases", async () => {
    // Nothing is enabled in the case source.
  });
} else {
  for (const testCase of cases) {
    test(`${testCase.test_id} ${testCase.name}`, async ({ request }) => {
      const record = await executeCase(testCase, bind(request), {
        runId,
        baseUrl: config.baseUrl,
        allowedHosts: config.allowedHosts,
        apiToken: config.apiToken,
        retryDelayMs: config.retryDelayMs,
      });
      await writeExecution(record);
      if (record.result === "FAIL" || record.result === "ERROR") {
        expect(record.result, record.failure_reason || record.result).toBe("PASS");
      }
    });
  }
}
