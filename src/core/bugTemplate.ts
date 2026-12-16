import { maskText } from "./mask";
import type { BugDraft, TestCase } from "../types";

export interface BugSource {
  testId: string;
  runId: string;
  testName: string;
  method: string;
  urlPath: string;
  expectedStatus: string;
  expectedField: string;
  expectedValue: string;
  actualStatus: string;
  failureReason: string;
  responseSnippet: string;
  reviewer: string;
  environment: string;
}

export function bugSourceFromCase(testCase: TestCase | undefined, row: Record<string, string>, environment: string): BugSource {
  return {
    testId: row.test_id ?? "",
    runId: row.run_id ?? "",
    testName: testCase?.name ?? row.test_id ?? "API test",
    method: testCase?.method ?? "GET",
    urlPath: testCase?.url_path ?? "(unknown path)",
    expectedStatus: testCase ? String(testCase.expected_status) : "(unknown)",
    expectedField: testCase?.expected_field ?? "",
    expectedValue: testCase?.expected_value ?? "",
    actualStatus: row.actual_status ?? "",
    failureReason: row.failure_reason ?? "",
    responseSnippet: row.response_snippet ?? "",
    reviewer: (row.reviewer ?? "").trim(),
    environment,
  };
}

export function buildBugDraft(source: BugSource): BugDraft {
  const failureReason = maskText(source.failureReason);
  const evidence = maskText(source.responseSnippet);
  const expectedField = source.expectedField
    ? `${source.expectedField} = ${source.expectedValue}`
    : "(no field assertion)";
  const summary = `[API] ${source.testName} - ${failureReason}`.slice(0, 255);
  const description = [
    `Environment: ${source.environment}`,
    `Steps: ${source.method} ${source.urlPath} with the test case data`,
    `Expected: status ${source.expectedStatus}, ${expectedField}`,
    `Actual: status ${source.actualStatus}`,
    `Evidence: ${evidence}`,
    `Traceability: ${source.testId}, ${source.runId}, approved by ${source.reviewer}`,
  ].join("\n");
  return {
    testId: source.testId,
    summary,
    description,
  };
}
