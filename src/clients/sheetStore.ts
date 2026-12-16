import { RESULT_HEADERS } from "../types";
import type { AgentResultFields, BugLinkWrite, SheetStore } from "../types";
import { logDryRun } from "../core/log";
import {
  assertAgentResult,
  assertBugLink,
  type CellWrite,
  gridFromValues,
  planUpserts,
  recordsFromGrid,
  requireHeaders,
  type ValuesApi,
} from "./sheetModel";

export class SheetsClient implements SheetStore {
  constructor(
    private readonly api: ValuesApi,
    private readonly dryRun: boolean,
  ) {}

  async readTab(tab: "TestCases" | "Results"): Promise<Record<string, string>[]> {
    const values = await this.api.getValues(tab);
    return recordsFromGrid(gridFromValues(values));
  }

  async upsertResults(items: AgentResultFields[]): Promise<void> {
    if (items.length === 0) return;
    for (const item of items) assertAgentResult(item);
    await this.writeTab("Results", items, RESULT_HEADERS);
  }

  async saveBugLinks(items: BugLinkWrite[]): Promise<void> {
    if (items.length === 0) return;
    for (const item of items) assertBugLink(item);
    await this.writeTab("Results", items, RESULT_HEADERS);
  }

  private async writeTab(tab: "Results", items: readonly object[], required: readonly string[]): Promise<void> {
    const rows = items.map((item) => {
      const row: Record<string, string> = {};
      for (const [key, value] of Object.entries(item)) {
        if (typeof value !== "string") throw new Error(`Refusing to write column: ${key}`);
        row[key] = value;
      }
      return row;
    });
    const grid = gridFromValues(await this.api.getValues(tab));
    requireHeaders(tab, grid.headers, required);
    const writes = planUpserts(tab, grid, rows, "result_key");
    if (this.dryRun) {
      logDryRun(
        "sheets",
        "upsert",
        writes.map((write) => ({ range: write.range, header: write.header, value: write.value })),
      );
      return;
    }
    if (writes.length === 0) return;
    await this.api.batchUpdate(writes);
  }
}

/** Used when DRY_RUN=true and Google credentials are not configured. */
export class DryRunSheets implements SheetStore {
  async readTab(): Promise<Record<string, string>[]> {
    return [];
  }

  async upsertResults(items: AgentResultFields[]): Promise<void> {
    for (const item of items) {
      assertAgentResult(item);
      logDryRun("sheets", "upsert", item);
    }
  }

  async saveBugLinks(items: BugLinkWrite[]): Promise<void> {
    for (const item of items) {
      assertBugLink(item);
      logDryRun("sheets", "saveBugLink", item);
    }
  }
}

export function writesIncludeHeader(writes: CellWrite[], header: string): boolean {
  return writes.some((write) => write.header === header);
}
