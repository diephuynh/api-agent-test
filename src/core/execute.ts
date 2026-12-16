import { classify, isRetryableMethod } from "./classify";
import { evaluate } from "./evaluate";
import { isRecord } from "./guards";
import { isSensitiveKey, maskSecrets, maskText } from "./mask";
import { resolveRequestUrl } from "./url";
import { resultKey, type ExecutionRecord, type HttpMethod, type TestCase } from "../types";

export interface HttpCall {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: string;
  timeoutMs: number;
}

export interface HttpResult {
  okTransport: boolean;
  status?: number;
  body?: unknown;
  errorMessage?: string;
}

export type Transport = (call: HttpCall) => Promise<HttpResult>;

export interface ExecuteOptions {
  runId: string;
  baseUrl: string;
  allowedHosts: readonly string[];
  apiToken: string;
  retryDelayMs: number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
}

const sleepDefault = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function parseBody(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return text;
  }
}

function headerRecord(testCase: TestCase, apiToken: string): { headers: Record<string, string>; secrets: string[] } {
  const headers: Record<string, string> = {};
  const secrets: string[] = [];
  if (apiToken.trim().length >= 4) secrets.push(apiToken.trim());
  if (testCase.headers_json.trim()) {
    const parsed = JSON.parse(testCase.headers_json) as unknown;
    if (isRecord(parsed)) {
      for (const [key, value] of Object.entries(parsed)) {
        if (value === undefined || value === null) continue;
        const text = typeof value === "string" ? value : JSON.stringify(value);
        headers[key] = text;
        if (isSensitiveKey(key) && text.trim().length >= 4) secrets.push(text.trim());
      }
    }
  }
  const hasAuthorization = Object.keys(headers).some((key) => key.toLowerCase() === "authorization");
  if (apiToken && !hasAuthorization) headers.Authorization = `Bearer ${apiToken}`;
  if (!Object.keys(headers).some((key) => key.toLowerCase() === "accept")) headers.Accept = "application/json";
  return { headers, secrets };
}

function snippet(body: unknown, secrets: readonly string[], transportError?: string): string {
  if (transportError) return maskText(transportError, secrets).slice(0, 500);
  const masked = maskSecrets(body ?? null, secrets);
  return JSON.stringify(masked).slice(0, 500);
}

export async function executeCase(testCase: TestCase, transport: Transport, options: ExecuteOptions): Promise<ExecutionRecord> {
  const sleep = options.sleep ?? sleepDefault;
  const now = options.now ?? (() => new Date());
  const url = resolveRequestUrl(options.baseUrl, testCase.url_path, options.allowedHosts);
  const { headers, secrets } = headerRecord(testCase, options.apiToken);
  const body = testCase.body_json.trim() ? testCase.body_json : undefined;
  if (body && !Object.keys(headers).some((key) => key.toLowerCase() === "content-type")) {
    headers["Content-Type"] = "application/json";
  }
  const retryable = isRetryableMethod(testCase.method);
  const maxAttempts = retryable ? 2 : 1;
  const attempts: Array<"pass" | "fail" | "error"> = [];
  let lastStatus: number | null = null;
  let lastBody: unknown = null;
  let lastError = "";
  let lastReasons: string[] = [];

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (attempt > 0) await sleep(options.retryDelayMs);
    let response: HttpResult;
    try {
      response = await transport({
        method: testCase.method,
        url,
        headers,
        body,
        timeoutMs: options.timeoutMs ?? 15_000,
      });
    } catch (error) {
      response = {
        okTransport: false,
        errorMessage: error instanceof Error ? error.message : "request failed",
      };
    }
    if (!response.okTransport) {
      attempts.push("error");
      lastStatus = null;
      lastBody = null;
      lastError = response.errorMessage || "network failure";
      lastReasons = [lastError];
      continue;
    }
    const status = response.status ?? 0;
    const evaluation = evaluate({
      status,
      body: response.body,
      expectedStatus: testCase.expected_status,
      expectedField: testCase.expected_field,
      expectedValue: testCase.expected_value,
    });
    lastStatus = status;
    lastBody = response.body;
    lastError = "";
    lastReasons = evaluation.reasons;
    if (evaluation.ok) {
      attempts.push("pass");
      break;
    }
    attempts.push("fail");
  }

  const result = classify(attempts);
  const failureReason =
    result === "PASS" ? "" : result === "FLAKY" ? "passed on retry" : maskText(lastReasons.join("; "), secrets).slice(0, 500);

  return {
    result_key: resultKey(options.runId, testCase.test_id),
    run_id: options.runId,
    test_id: testCase.test_id,
    name: testCase.name,
    method: testCase.method as HttpMethod,
    url_path: testCase.url_path,
    executed_at: now().toISOString(),
    result,
    actual_status: lastStatus === null ? "" : String(lastStatus),
    failure_reason: failureReason,
    response_snippet: snippet(lastBody, secrets, lastError || undefined),
  };
}
