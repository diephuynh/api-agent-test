import type { ExecutionRecord } from "../types";

export const SLACK_DETAIL_LIMIT = 10;

export function sheetReviewLink(sheetId: string, needsReview = true): string {
  if (!sheetId) {
    return needsReview ? "Review and type YES or NO in the Results sheet." : "Results are in the Results sheet.";
  }
  const url = `https://docs.google.com/spreadsheets/d/${sheetId}/edit`;
  return needsReview ? `Review and type YES or NO: ${url}` : `Results: ${url}`;
}

export function failureMessage(record: ExecutionRecord, sheetId: string): string {
  return [
    `:red_circle: ${record.result} ${record.test_id} - ${record.name}`,
    `Reason: ${record.failure_reason || record.result}`,
    `Run: ${record.run_id}`,
    sheetReviewLink(sheetId),
  ].join("\n");
}

export function failureSummary(records: ExecutionRecord[], sheetId: string): string {
  const runId = records[0]?.run_id ?? "";
  const lines = records.slice(0, 30).map((record) => `- ${record.test_id} ${record.name}: ${record.failure_reason || record.result}`);
  const extra = records.length > 30 ? `\n- ${records.length - 30} more failures are in the Results sheet` : "";
  return [
    `:red_circle: ${records.length} failures in run ${runId}`,
    ...lines,
    extra,
    sheetReviewLink(sheetId),
  ]
    .filter((line) => line !== "")
    .join("\n");
}

export function failureMessages(records: ExecutionRecord[], sheetId: string): string[] {
  const failures = records.filter((record) => record.result === "FAIL" || record.result === "ERROR");
  if (failures.length === 0) return [];
  if (failures.length > SLACK_DETAIL_LIMIT) return [failureSummary(failures, sheetId)];
  return failures.map((record) => failureMessage(record, sheetId));
}

/** One message for the whole run. Failure details stay in the same message, capped to avoid channel noise. */
export function runSummaryMessage(records: ExecutionRecord[], sheetId: string): string {
  const counts = { PASS: 0, FAIL: 0, FLAKY: 0, ERROR: 0 };
  for (const record of records) counts[record.result] += 1;
  const total = records.length;
  const passRate = total === 0 ? 0 : (counts.PASS / total) * 100;
  const failures = records.filter((record) => record.result === "FAIL" || record.result === "ERROR");
  const icon = failures.length > 0 ? ":red_circle:" : counts.FLAKY > 0 ? ":large_yellow_circle:" : ":white_check_mark:";
  const listed = failures.slice(0, SLACK_DETAIL_LIMIT).map((record) => `- ${record.test_id} ${record.name}: ${record.failure_reason || record.result}`);
  const hidden = failures.length - listed.length;
  const failureBlock =
    failures.length === 0
      ? "No failures."
      : ["Failures:", ...listed, hidden > 0 ? `- ${hidden} more failures are in the Results sheet` : ""].filter((line) => line !== "").join("\n");
  return [
    `${icon} API test report ${records[0]?.run_id ?? "unknown"}`,
    `Pass rate: ${passRate.toFixed(1)}% (${counts.PASS}/${total} PASS)`,
    `PASS ${counts.PASS} · FAIL ${counts.FAIL} · FLAKY ${counts.FLAKY} · ERROR ${counts.ERROR}`,
    failureBlock,
    sheetReviewLink(sheetId, failures.length > 0),
  ].join("\n");
}

export function bugLinkedMessage(testId: string, bugKey: string, bugUrl: string): string {
  return `:white_check_mark: Bug ${bugKey} linked for ${testId}\n${bugUrl}`;
}
