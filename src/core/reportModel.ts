import type { ExecutionRecord, ReportRow, ResultStatus, TestCase } from "../types";
import { isResultStatus } from "../types";

export interface ReportModel {
  title: string;
  runId: string;
  environment: string;
  generatedAt: string;
  total: number;
  counts: Record<ResultStatus, number>;
  passRate: number;
  failures: ReportRow[];
  flaky: ReportRow[];
}

export function reportTitle(runId: string): string {
  return `API Test Report ${runId}`.slice(0, 255);
}

export function rowsFromExecutions(executions: ExecutionRecord[]): ReportRow[] {
  return executions.map((record) => ({
    test_id: record.test_id,
    name: record.name,
    result: record.result,
    actual_status: record.actual_status,
    failure_reason: record.failure_reason,
    bug_key: "",
    bug_url: "",
  }));
}

export function rowsFromSheet(results: Record<string, string>[], cases: TestCase[], runId: string): ReportRow[] {
  const names = new Map(cases.map((testCase) => [testCase.test_id, testCase.name]));
  return results
    .filter((row) => row.run_id === runId)
    .map((row) => {
      const result = (row.result ?? "").trim().toUpperCase();
      if (!isResultStatus(result)) {
        throw new Error(`Unknown result value on test ${row.test_id || "(missing id)"}`);
      }
      return {
        test_id: row.test_id ?? "",
        name: names.get(row.test_id ?? "") ?? row.test_id ?? "",
        result,
        actual_status: row.actual_status ?? "",
        failure_reason: row.failure_reason ?? "",
        bug_key: row.bug_key ?? "",
        bug_url: row.bug_url ?? "",
      };
    });
}

export function buildReport(input: {
  runId: string;
  environment: string;
  generatedAt: string;
  rows: ReportRow[];
}): ReportModel {
  const counts: Record<ResultStatus, number> = { PASS: 0, FAIL: 0, FLAKY: 0, ERROR: 0 };
  for (const row of input.rows) counts[row.result] += 1;
  const total = input.rows.length;
  const passRate = total === 0 ? 0 : (counts.PASS / total) * 100;
  return {
    title: reportTitle(input.runId),
    runId: input.runId,
    environment: input.environment,
    generatedAt: input.generatedAt,
    total,
    counts,
    passRate,
    failures: input.rows.filter((row) => row.result === "FAIL" || row.result === "ERROR"),
    flaky: input.rows.filter((row) => row.result === "FLAKY"),
  };
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function cell(value: string): string {
  return escapeHtml(value).replaceAll("\n", "<br/>");
}

function bugCell(row: ReportRow): string {
  if (row.bug_key && /^https:\/\/[^\s"'<>]+$/.test(row.bug_url)) {
    return `<a href="${escapeHtml(row.bug_url)}">${escapeHtml(row.bug_key)}</a>`;
  }
  return cell(row.bug_key);
}

function resultTable(rows: ReportRow[]): string {
  if (rows.length === 0) return "<p>None.</p>";
  const body = rows
    .map(
      (row) =>
        `<tr><td>${cell(row.test_id)}</td><td>${cell(row.name)}</td><td>${cell(row.result)}</td><td>${cell(row.actual_status)}</td><td>${cell(row.failure_reason)}</td><td>${bugCell(row)}</td></tr>`,
    )
    .join("");
  return `<table><tbody><tr><th>Test</th><th>Name</th><th>Result</th><th>Status</th><th>Reason</th><th>Bug</th></tr>${body}</tbody></table>`;
}

export function renderReport(model: ReportModel): string {
  const rate = model.passRate.toFixed(1);
  return [
    `<h1>${escapeHtml(model.title)}</h1>`,
    `<p>Environment: ${escapeHtml(model.environment)}</p>`,
    `<p>Generated: ${escapeHtml(model.generatedAt)}</p>`,
    `<p>Total ${model.total} · PASS ${model.counts.PASS} · FAIL ${model.counts.FAIL} · FLAKY ${model.counts.FLAKY} · ERROR ${model.counts.ERROR}</p>`,
    `<p>Pass rate: ${rate}% (${model.counts.PASS}/${model.total} PASS)</p>`,
    "<h2>Failures</h2>",
    resultTable(model.failures),
    "<h2>Flaky</h2>",
    resultTable(model.flaky),
  ].join("");
}
