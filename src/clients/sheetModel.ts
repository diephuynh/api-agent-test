import { AGENT_RESULT_FIELDS, BUG_LINK_FIELDS, HUMAN_COLUMNS } from "../types";

export interface CellWrite {
  range: string;
  value: string;
  header: string;
}

export interface SheetGrid {
  headers: string[];
  rows: string[][];
}

export interface ValuesApi {
  getValues(tab: string): Promise<string[][]>;
  batchUpdate(writes: CellWrite[]): Promise<void>;
}

export function columnLetter(index: number): string {
  if (!Number.isInteger(index) || index < 0) {
    throw new Error("Column index must be a non-negative integer");
  }
  let n = index + 1;
  let letters = "";
  while (n > 0) {
    const remainder = (n - 1) % 26;
    letters = String.fromCharCode(65 + remainder) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

function asRecord(item: object): Record<string, unknown> {
  return item as Record<string, unknown>;
}

export function assertAllowedFields(item: object, allowed: readonly string[]): void {
  for (const key of Object.keys(item)) {
    if (allowed.includes(key)) continue;
    if ((HUMAN_COLUMNS as readonly string[]).includes(key)) {
      throw new Error(`Refusing to write human-owned column: ${key}`);
    }
    throw new Error(`Refusing to write column: ${key}`);
  }
}

export function assertAgentResult(item: object): void {
  const record = asRecord(item);
  assertAllowedFields(record, AGENT_RESULT_FIELDS);
  const key = record.result_key;
  if (typeof key !== "string" || key.trim().length === 0) throw new Error("Missing result_key");
}

export function assertBugLink(item: object): void {
  const record = asRecord(item);
  assertAllowedFields(record, BUG_LINK_FIELDS);
  for (const field of BUG_LINK_FIELDS) {
    const value = record[field];
    if (typeof value !== "string" || value.trim().length === 0) throw new Error(`Missing ${field}`);
  }
}

export function gridFromValues(values: string[][]): SheetGrid {
  const headerRow = values[0];
  if (!headerRow || headerRow.every((cell) => cell.trim() === "")) {
    throw new Error("Sheet tab is empty; add a header row");
  }
  const headers = headerRow.map((cell) => cell.trim());
  const rows = values.slice(1).map((row) => headers.map((_, index) => String(row[index] ?? "")));
  while (rows.length > 0) {
    const last = rows[rows.length - 1];
    if (!last || !last.every((cell) => cell.trim() === "")) break;
    rows.pop();
  }
  return { headers, rows };
}

export function requireHeaders(tab: string, headers: readonly string[], required: readonly string[]): void {
  const present = new Set(headers);
  const missing = required.filter((header) => !present.has(header));
  if (missing.length > 0) throw new Error(`${tab} sheet is missing columns: ${missing.join(", ")}`);
}

export function recordsFromGrid(grid: SheetGrid): Record<string, string>[] {
  return grid.rows
    .filter((row) => row.some((cell) => cell.trim() !== ""))
    .map((row) => {
      const record: Record<string, string> = {};
      grid.headers.forEach((header, index) => {
        if (!header) return;
        record[header] = row[index] ?? "";
      });
      return record;
    });
}

export function planUpserts(tab: string, grid: SheetGrid, items: Record<string, string>[], keyColumn: string): CellWrite[] {
  const headerIndex = new Map<string, number>();
  grid.headers.forEach((header, index) => {
    if (header) headerIndex.set(header, index);
  });
  const keyIndex = headerIndex.get(keyColumn);
  if (keyIndex === undefined) throw new Error(`${tab} sheet is missing column ${keyColumn}`);

  const rows = grid.rows.map((row) => [...row]);
  const writes: CellWrite[] = [];
  for (const item of items) {
    for (const column of HUMAN_COLUMNS) {
      if (Object.prototype.hasOwnProperty.call(item, column)) {
        throw new Error(`Refusing to write human-owned column: ${column}`);
      }
    }
    const keyValue = item[keyColumn]?.trim() ?? "";
    if (!keyValue) throw new Error(`Missing ${keyColumn}`);
    const matches: number[] = [];
    rows.forEach((row, index) => {
      if ((row[keyIndex] ?? "").trim() === keyValue) matches.push(index);
    });
    if (matches.length > 1) throw new Error(`Duplicate ${keyColumn} "${keyValue}" on ${tab}`);
    let rowIdx = matches[0];
    if (rowIdx === undefined) {
      rowIdx = rows.length;
      rows.push(Array.from({ length: grid.headers.length }, () => ""));
    }
    const row = rows[rowIdx];
    if (!row) throw new Error(`Missing row for ${keyValue}`);
    const sheetRow = rowIdx + 2;
    for (const [header, value] of Object.entries(item)) {
      const columnIndex = headerIndex.get(header);
      if (columnIndex === undefined) throw new Error(`${tab} sheet is missing column ${header}`);
      row[columnIndex] = value;
      writes.push({
        range: `${tab}!${columnLetter(columnIndex)}${sheetRow}`,
        header,
        value,
      });
    }
  }
  return writes;
}
