import { describe, expect, it, vi } from "vitest";
import { columnLetter, gridFromValues, planUpserts, type ValuesApi } from "../../src/clients/sheetModel";
import { SheetsClient } from "../../src/clients/sheetStore";
import { RESULT_HEADERS, type AgentResultFields } from "../../src/types";

const headers = [...RESULT_HEADERS];

function resultRow(overrides: Record<string, string> = {}): string[] {
  return headers.map((header) => overrides[header] ?? "");
}

const fields: AgentResultFields = {
  result_key: "run-1:TC001",
  run_id: "run-1",
  test_id: "TC001",
  executed_at: "2026-12-16T00:00:00.000Z",
  result: "FAIL",
  actual_status: "500",
  failure_reason: "status 500, expected 200",
  response_snippet: "{}",
};

describe("sheet planner", () => {
  it("converts column indexes to letters", () => {
    expect(columnLetter(0)).toBe("A");
    expect(columnLetter(25)).toBe("Z");
    expect(columnLetter(26)).toBe("AA");
  });

  it("updates an existing result without writing human columns or the bug key", () => {
    const grid = gridFromValues([
      headers,
      resultRow({ result_key: "run-1:TC001", approval: "YES", reviewer: "Ada", review_note: "keep", bug_key: "QA-9", result: "FAIL" }),
    ]);
    const writes = planUpserts("Results", grid, [{ ...fields }], "result_key");
    const written = writes.map((write) => write.header);
    expect(written).not.toContain("approval");
    expect(written).not.toContain("reviewer");
    expect(written).not.toContain("review_note");
    expect(written).not.toContain("bug_key");
    expect(writes.every((write) => write.range.endsWith("2"))).toBe(true);
  });

  it("refuses a payload that includes a human column", () => {
    const grid = gridFromValues([headers]);
    expect(() => planUpserts("Results", grid, [{ ...fields, approval: "YES" }], "result_key")).toThrow(/human-owned/);
  });

  it("refuses duplicate result keys", () => {
    const grid = gridFromValues([
      headers,
      resultRow({ result_key: "run-1:TC001" }),
      resultRow({ result_key: "run-1:TC001" }),
    ]);
    expect(() => planUpserts("Results", grid, [{ ...fields }], "result_key")).toThrow(/Duplicate/);
  });

  it("appends a new result on the next row", () => {
    const grid = gridFromValues([headers, resultRow({ result_key: "run-1:TC000" })]);
    const writes = planUpserts("Results", grid, [{ ...fields }], "result_key");
    expect(writes.some((write) => write.range.endsWith("3"))).toBe(true);
  });
});

describe("SheetsClient", () => {
  it("does not call the API when the payload includes a human column", async () => {
    const api: ValuesApi = { getValues: vi.fn(async () => [headers]), batchUpdate: vi.fn(async () => {}) };
    const client = new SheetsClient(api, false);
    await expect(client.upsertResults([{ ...fields, approval: "YES" } as AgentResultFields])).rejects.toThrow(/human-owned/);
    expect(api.getValues).not.toHaveBeenCalled();
    expect(api.batchUpdate).not.toHaveBeenCalled();
  });

  it("logs a dry run and does not batch update", async () => {
    const api: ValuesApi = {
      getValues: vi.fn(async () => [headers, resultRow({ result_key: fields.result_key, approval: "YES" })]),
      batchUpdate: vi.fn(async () => {}),
    };
    const lines: string[] = [];
    const original = console.log;
    console.log = (line?: unknown) => {
      lines.push(String(line));
    };
    try {
      await new SheetsClient(api, true).upsertResults([fields]);
    } finally {
      console.log = original;
    }
    expect(api.batchUpdate).not.toHaveBeenCalled();
    expect(lines.join("\n")).toContain("[dry-run] sheets upsert");
    expect(lines.join("\n")).not.toContain("approval");
  });

  it("writes cells when dry run is off", async () => {
    const api: ValuesApi = {
      getValues: vi.fn(async () => [headers]),
      batchUpdate: vi.fn(async () => {}),
    };
    await new SheetsClient(api, false).upsertResults([fields]);
    expect(api.batchUpdate).toHaveBeenCalledOnce();
  });
});
