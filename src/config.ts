import { readFileSync, existsSync } from "node:fs";
import { parseAllowedHosts, parseBaseUrl } from "./core/url";

export interface AppConfig {
  baseUrl: string;
  allowedHosts: string[];
  apiToken: string;
  googleServiceAccountJson: string;
  sheetId: string;
  slackWebhookUrl: string;
  atlassianSite: string;
  atlassianEmail: string;
  atlassianApiToken: string;
  jiraProjectKey: string;
  confluenceSpaceId: string;
  confluenceParentId: string;
  dryRun: boolean;
  runId?: string;
  casesFile?: string;
  retryDelayMs: number;
  environmentHost: string;
}

function readEnv(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const value = env[name];
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function applyEnvText(contents: string, env: NodeJS.ProcessEnv): void {
  for (const line of contents.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const separator = trimmed.indexOf("=");
    if (separator === -1) continue;
    const key = trimmed.slice(0, separator).trim();
    if (!key || env[key] !== undefined) continue;
    let value = trimmed.slice(separator + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    env[key] = value;
  }
}

export function loadEnvFile(filePath = ".env", env: NodeJS.ProcessEnv = process.env): void {
  if (!existsSync(filePath)) return;
  applyEnvText(readFileSync(filePath, "utf8"), env);
}

export function createRunId(date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return [
    "run-",
    String(date.getUTCFullYear()),
    pad(date.getUTCMonth() + 1),
    pad(date.getUTCDate()),
    "-",
    pad(date.getUTCHours()),
    pad(date.getUTCMinutes()),
    pad(date.getUTCSeconds()),
  ].join("");
}

function parseDryRun(value: string | undefined): boolean {
  if (value === undefined) return true;
  if (value === "true") return true;
  if (value === "false") return false;
  throw new Error("DRY_RUN must be true or false");
}

function parseRetryDelay(value: string | undefined): number {
  if (value === undefined) return 1000;
  if (!/^\d+$/.test(value)) throw new Error("RETRY_DELAY_MS must be a non-negative integer");
  return Number(value);
}

function parseRunId(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (!/^[A-Za-z0-9._-]+$/.test(value)) throw new Error("RUN_ID contains unsupported characters");
  return value;
}

export function parseConfig(env: NodeJS.ProcessEnv): AppConfig {
  const baseUrl = readEnv(env, "BASE_URL");
  const allowedRaw = readEnv(env, "ALLOWED_HOSTS");
  if (!baseUrl) throw new Error("BASE_URL is required");
  if (!allowedRaw) throw new Error("ALLOWED_HOSTS is required");
  const allowedHosts = parseAllowedHosts(allowedRaw);
  if (allowedHosts.length === 0) throw new Error("ALLOWED_HOSTS is required");
  const parsedBase = parseBaseUrl(baseUrl, allowedHosts);
  return {
    baseUrl: parsedBase.toString(),
    allowedHosts,
    apiToken: readEnv(env, "API_TOKEN") ?? "",
    googleServiceAccountJson: readEnv(env, "GOOGLE_SERVICE_ACCOUNT_JSON") ?? "",
    sheetId: readEnv(env, "SHEET_ID") ?? "",
    slackWebhookUrl: readEnv(env, "SLACK_WEBHOOK_URL") ?? "",
    atlassianSite: readEnv(env, "ATLASSIAN_SITE") ?? "",
    atlassianEmail: readEnv(env, "ATLASSIAN_EMAIL") ?? "",
    atlassianApiToken: readEnv(env, "ATLASSIAN_API_TOKEN") ?? "",
    jiraProjectKey: readEnv(env, "JIRA_PROJECT_KEY") ?? "",
    confluenceSpaceId: readEnv(env, "CONFLUENCE_SPACE_ID") ?? "",
    confluenceParentId: readEnv(env, "CONFLUENCE_PARENT_ID") ?? "",
    dryRun: parseDryRun(readEnv(env, "DRY_RUN")),
    runId: parseRunId(readEnv(env, "RUN_ID")),
    casesFile: readEnv(env, "CASES_FILE"),
    retryDelayMs: parseRetryDelay(readEnv(env, "RETRY_DELAY_MS")),
    environmentHost: parsedBase.host,
  };
}

export function loadConfig(): AppConfig {
  loadEnvFile();
  return parseConfig(process.env);
}
