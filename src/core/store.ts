import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { CASES_PATH, EXECUTIONS_DIR, RUN_PATH, TMP_DIR } from "../paths";
import { isResultStatus, type ExecutionRecord, type TestCase } from "../types";
import { isRecord } from "./guards";

function safeTestFile(testId: string): string {
  const cleaned = testId.replace(/[^A-Za-z0-9._-]+/g, "_");
  if (!cleaned) throw new Error("test_id is empty");
  return `${cleaned}.json`;
}

export async function prepareRun(runId: string): Promise<void> {
  await mkdir(TMP_DIR, { recursive: true });
  await rm(EXECUTIONS_DIR, { recursive: true, force: true });
  await mkdir(EXECUTIONS_DIR, { recursive: true });
  await writeFile(RUN_PATH, `${JSON.stringify({ runId }, null, 2)}\n`);
}

export async function writeCasesFile(cases: TestCase[], casesPath = CASES_PATH): Promise<void> {
  await mkdir(path.dirname(casesPath), { recursive: true });
  await writeFile(casesPath, `${JSON.stringify(cases, null, 2)}\n`);
}

export async function writeExecution(record: ExecutionRecord, dir = EXECUTIONS_DIR): Promise<void> {
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, safeTestFile(record.test_id)), `${JSON.stringify(record, null, 2)}\n`);
}

function parseExecution(value: unknown, fileName: string): ExecutionRecord {
  if (!isRecord(value) || typeof value.test_id !== "string" || typeof value.result !== "string" || !isResultStatus(value.result)) {
    throw new Error(`Execution file ${fileName} is invalid`);
  }
  return value as unknown as ExecutionRecord;
}

export async function readExecutions(dir = EXECUTIONS_DIR): Promise<ExecutionRecord[]> {
  let names: string[] = [];
  try {
    names = await readdir(dir);
  } catch (error) {
    if (isRecord(error) && error.code === "ENOENT") return [];
    throw error;
  }
  const records: ExecutionRecord[] = [];
  for (const name of names.filter((entry) => entry.endsWith(".json")).sort()) {
    const parsed: unknown = JSON.parse(await readFile(path.join(dir, name), "utf8"));
    records.push(parseExecution(parsed, name));
  }
  return records;
}
