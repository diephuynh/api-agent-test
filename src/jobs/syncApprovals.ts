import { bugSourceFromCase, buildBugDraft } from "../core/bugTemplate";
import { isEligibleForBug } from "../core/eligibility";
import { bugLinkedMessage } from "../core/slackMessages";
import type { BugLinkWrite, IssueTracker, SheetStore, SlackClient, TestCase } from "../types";

export async function syncApprovals(input: {
  results: Record<string, string>[];
  cases: TestCase[];
  tracker: IssueTracker;
  sheets: Pick<SheetStore, "saveBugLinks">;
  slack: SlackClient;
  environment: string;
}): Promise<{ runIds: string[]; errors: string[] }> {
  const casesById = new Map(input.cases.map((testCase) => [testCase.test_id, testCase]));
  const touched = new Set<string>();
  const errors: string[] = [];

  for (const row of input.results) {
    const approved = (row.approval ?? "").trim().toUpperCase() === "YES";
    const reviewer = (row.reviewer ?? "").trim();
    const bugKey = (row.bug_key ?? "").trim();
    if (approved && reviewer && !bugKey && (!(row.test_id ?? "").trim() || !(row.result_key ?? "").trim())) {
      errors.push("Skipping an approved row that is missing test_id or result_key");
      continue;
    }
    if (!isEligibleForBug(row)) continue;

    try {
      const draft = buildBugDraft(bugSourceFromCase(casesById.get(row.test_id ?? ""), row, input.environment));
      const existing = await input.tracker.searchOpenBug(row.test_id ?? "");
      const linked = existing ?? (await input.tracker.createBug(draft));
      if (existing) await input.tracker.comment(existing.key, draft.description);
      const write: BugLinkWrite = {
        result_key: row.result_key ?? "",
        bug_key: linked.key,
        bug_url: linked.url,
      };
      await input.sheets.saveBugLinks([write]);
      if (row.run_id) touched.add(row.run_id);
      await input.slack.send(bugLinkedMessage(row.test_id ?? "", linked.key, linked.url));
    } catch (error) {
      errors.push(`${row.test_id || row.result_key}: ${error instanceof Error ? error.message : "sync failed"}`);
    }
  }

  return { runIds: [...touched], errors };
}
