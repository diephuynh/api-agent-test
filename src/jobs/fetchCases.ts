import { readFile } from "node:fs/promises";
import { rm } from "node:fs/promises";
import type { AppConfig } from "../config";
import { resolveRequestUrl } from "../core/url";
import { writeCasesFile } from "../core/store";
import { CASES_PATH } from "../paths";
import { isEnabled, parseEnabledCases } from "../schema";
import type { SheetStore, TestCase } from "../types";
import { isRecord } from "../core/guards";

export async function loadCaseRows(config: AppConfig, sheets: SheetStore): Promise<unknown[]> {
  if (config.casesFile) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(await readFile(config.casesFile, "utf8"));
    } catch {
      throw new Error("CASES_FILE could not be read as JSON");
    }
    if (!Array.isArray(parsed)) throw new Error("CASES_FILE must contain a JSON array");
    return parsed;
  }
  if (!config.sheetId && !config.googleServiceAccountJson) {
    throw new Error("Set CASES_FILE or configure Google Sheets");
  }
  return sheets.readTab("TestCases");
}

export function selectCases(rows: unknown[], baseUrl: string, allowedHosts: readonly string[]): TestCase[] {
  const { cases, errors } = parseEnabledCases(rows);
  for (const testCase of cases) {
    try {
      resolveRequestUrl(baseUrl, testCase.url_path, allowedHosts);
    } catch (error) {
      errors.push(`${testCase.test_id}: ${error instanceof Error ? error.message : "invalid url"}`);
    }
  }
  if (errors.length > 0) throw new Error(`Invalid test cases:\n${errors.join("\n")}`);
  return cases;
}

export async function fetchCases(config: AppConfig, sheets: SheetStore, casesPath = CASES_PATH): Promise<TestCase[]> {
  const rows = await loadCaseRows(config, sheets);
  const disabled = rows.filter((row) => isRecord(row) && !isEnabled(row.enabled)).length;
  let cases: TestCase[];
  try {
    cases = selectCases(rows, config.baseUrl, config.allowedHosts);
  } catch (error) {
    await rm(casesPath, { force: true });
    throw error;
  }
  await writeCasesFile(cases, casesPath);
  const source = config.casesFile ? config.casesFile : "Google Sheets";
  console.log(`Loaded ${cases.length} enabled cases from ${source} (${disabled} disabled)`);
  if (cases.length === 0) console.warn("No enabled test cases.");
  return cases;
}
