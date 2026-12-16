import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { createConfluenceClient } from "./clients/confluence";
import { createSheetStore } from "./clients/googleSheets";
import { createJiraClient } from "./clients/jira";
import { createSlackClient } from "./clients/slack";
import { createRunId, loadConfig, type AppConfig } from "./config";
import { rowsFromExecutions, rowsFromSheet } from "./core/reportModel";
import { prepareRun, readExecutions } from "./core/store";
import { fetchCases, loadCaseRows, selectCases } from "./jobs/fetchCases";
import { publishResults } from "./jobs/publishResults";
import { publishRunReport } from "./jobs/report";
import { syncApprovals } from "./jobs/syncApprovals";
import { importOpenApi } from "./swagger/importOpenApi";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Command failed";
}

function runPlaywright(): Promise<number> {
  const binary = path.join("node_modules", ".bin", process.platform === "win32" ? "playwright.cmd" : "playwright");
  return new Promise((resolve, reject) => {
    const child = spawn(binary, ["test"], { stdio: "inherit", env: process.env });
    child.on("error", reject);
    child.on("exit", (code) => resolve(code ?? 1));
  });
}

function clients(config: AppConfig) {
  return {
    sheets: createSheetStore(config),
    slack: createSlackClient({ webhookUrl: config.slackWebhookUrl, dryRun: config.dryRun }),
    tracker: createJiraClient({
      site: config.atlassianSite,
      email: config.atlassianEmail,
      apiToken: config.atlassianApiToken,
      projectKey: config.jiraProjectKey,
      dryRun: config.dryRun,
    }),
    publisher: createConfluenceClient({
      site: config.atlassianSite,
      email: config.atlassianEmail,
      apiToken: config.atlassianApiToken,
      spaceId: config.confluenceSpaceId,
      parentId: config.confluenceParentId,
      dryRun: config.dryRun,
    }),
  };
}

async function testApi(): Promise<number> {
  const config = loadConfig();
  const runId = config.runId ?? createRunId();
  process.env.RUN_ID = runId;
  if (config.dryRun) {
    console.log("[dry-run] writes to Sheets, Slack, Jira, and Confluence will be logged only");
  }
  const { sheets, slack, publisher } = clients(config);
  await prepareRun(runId);
  await fetchCases(config, sheets);
  console.log(`Run ${runId}`);
  const testCode = await runPlaywright();
  const executions = await readExecutions();
  const errors: string[] = [];
  try {
    await publishResults({ executions, sheetId: config.sheetId, sheets, slack });
  } catch (error) {
    errors.push(errorMessage(error));
  }
  try {
    await publishRunReport({
      runId,
      environment: config.environmentHost,
      generatedAt: new Date().toISOString(),
      rows: rowsFromExecutions(executions),
      publisher,
    });
  } catch (error) {
    errors.push(errorMessage(error));
  }
  if (errors.length > 0) {
    console.error(errors.join("\n"));
    return 1;
  }
  console.log(`Finished ${runId} with Playwright exit code ${testCode}`);
  return testCode;
}

async function syncCommand(): Promise<number> {
  const config = loadConfig();
  if (config.dryRun) {
    console.log("[dry-run] writes to Sheets, Slack, Jira, and Confluence will be logged only");
  }
  const { sheets, slack, tracker, publisher } = clients(config);
  const cases = selectCases(await loadCaseRows(config, sheets), config.baseUrl, config.allowedHosts);
  const { runIds, errors } = await syncApprovals({
    results: await sheets.readTab("Results"),
    cases,
    tracker,
    sheets,
    slack,
    environment: config.environmentHost,
  });
  const refreshed = await sheets.readTab("Results");
  for (const runId of runIds) {
    await publishRunReport({
      runId,
      environment: config.environmentHost,
      generatedAt: new Date().toISOString(),
      rows: rowsFromSheet(refreshed, cases, runId),
      publisher,
    });
  }
  if (errors.length > 0) {
    console.error(errors.join("\n"));
    return 1;
  }
  console.log(`Synced approvals for ${runIds.length} run(s)`);
  return 0;
}

async function importSwagger(args: string[]): Promise<number> {
  const input = args[0];
  const output = args[1] ?? "sample/cases.json";
  if (!input) {
    console.error("Usage: npm run import:swagger -- <openapi.yaml> [out.json]");
    return 1;
  }
  let doc: unknown;
  try {
    doc = parseYaml(await readFile(input, "utf8"));
  } catch {
    throw new Error("Could not parse the OpenAPI document");
  }
  const { cases, warnings } = importOpenApi(doc);
  for (const warning of warnings) console.warn(`warning: ${warning}`);
  await mkdir(path.dirname(output), { recursive: true });
  await writeFile(output, `${JSON.stringify(cases, null, 2)}\n`);
  console.log(`Wrote ${cases.length} cases to ${output}`);
  return 0;
}

async function main(): Promise<number> {
  const [command, ...args] = process.argv.slice(2);
  if (command === "test:api") return testApi();
  if (command === "sync:approvals") return syncCommand();
  if (command === "import:swagger") return importSwagger(args);
  console.error("Usage: tsx src/cli.ts <test:api|sync:approvals|import:swagger>");
  return 1;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    console.error(errorMessage(error));
    process.exitCode = 1;
  });
