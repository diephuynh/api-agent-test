export const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;
export type HttpMethod = (typeof HTTP_METHODS)[number];

export const RESULT_STATUSES = ["PASS", "FAIL", "FLAKY", "ERROR"] as const;
export type ResultStatus = (typeof RESULT_STATUSES)[number];

export const RETRYABLE_METHODS = ["GET", "HEAD", "OPTIONS"] as const;

export const TEST_CASE_HEADERS = [
  "test_id",
  "name",
  "method",
  "url_path",
  "headers_json",
  "body_json",
  "expected_status",
  "expected_field",
  "expected_value",
  "priority",
  "enabled",
] as const;

export const RESULT_HEADERS = [
  "result_key",
  "run_id",
  "test_id",
  "executed_at",
  "result",
  "actual_status",
  "failure_reason",
  "response_snippet",
  "approval",
  "reviewer",
  "review_note",
  "bug_key",
  "bug_url",
] as const;

export const HUMAN_COLUMNS = ["approval", "reviewer", "review_note"] as const;

export const AGENT_RESULT_FIELDS = [
  "result_key",
  "run_id",
  "test_id",
  "executed_at",
  "result",
  "actual_status",
  "failure_reason",
  "response_snippet",
] as const;

export const BUG_LINK_FIELDS = ["result_key", "bug_key", "bug_url"] as const;

export interface TestCase {
  test_id: string;
  name: string;
  method: HttpMethod;
  url_path: string;
  headers_json: string;
  body_json: string;
  expected_status: number;
  expected_field: string;
  expected_value: string;
  priority: string;
  enabled: boolean;
}

export interface AgentResultFields {
  result_key: string;
  run_id: string;
  test_id: string;
  executed_at: string;
  result: ResultStatus;
  actual_status: string;
  failure_reason: string;
  response_snippet: string;
}

export interface BugLinkWrite {
  result_key: string;
  bug_key: string;
  bug_url: string;
}

export interface ExecutionRecord extends AgentResultFields {
  name: string;
  method: HttpMethod;
  url_path: string;
}

export interface ReportRow {
  test_id: string;
  name: string;
  result: ResultStatus;
  actual_status: string;
  failure_reason: string;
  bug_key: string;
  bug_url: string;
}

export interface BugDraft {
  testId: string;
  summary: string;
  description: string;
}

export interface LinkedBug {
  key: string;
  url: string;
}

export interface SheetStore {
  readTab(tab: "TestCases" | "Results"): Promise<Record<string, string>[]>;
  upsertResults(items: AgentResultFields[]): Promise<void>;
  saveBugLinks(items: BugLinkWrite[]): Promise<void>;
}

export interface SlackClient {
  send(text: string): Promise<void>;
}

export interface IssueTracker {
  searchOpenBug(testId: string): Promise<LinkedBug | null>;
  comment(key: string, text: string): Promise<void>;
  createBug(draft: BugDraft): Promise<LinkedBug>;
}

export interface PagePublisher {
  publish(title: string, storageHtml: string): Promise<{ id: string; action: "create" | "update" }>;
}

export function resultKey(runId: string, testId: string): string {
  return `${runId}:${testId}`;
}

export function isResultStatus(value: string): value is ResultStatus {
  return (RESULT_STATUSES as readonly string[]).includes(value);
}
