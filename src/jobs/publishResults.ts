import { withTimeoutRetry } from "../clients/http";
import { maskText } from "../core/mask";
import { runSummaryMessage } from "../core/slackMessages";
import type { AgentResultFields, ExecutionRecord, SheetStore, SlackClient } from "../types";

function toAgentFields(record: ExecutionRecord): AgentResultFields {
  return {
    result_key: record.result_key,
    run_id: record.run_id,
    test_id: record.test_id,
    executed_at: record.executed_at,
    result: record.result,
    actual_status: record.actual_status,
    failure_reason: maskText(record.failure_reason),
    response_snippet: maskText(record.response_snippet),
  };
}

export async function publishResults(input: {
  executions: ExecutionRecord[];
  sheetId: string;
  sheets: SheetStore;
  slack: SlackClient;
}): Promise<void> {
  const rows = input.executions.map(toAgentFields);
  if (rows.length > 0) await withTimeoutRetry("Sheets upsert", () => input.sheets.upsertResults(rows));
  if (input.executions.length > 0) {
    await input.slack.send(runSummaryMessage(input.executions, input.sheetId));
  }
}
