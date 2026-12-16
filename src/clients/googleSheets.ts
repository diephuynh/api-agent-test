import { existsSync, readFileSync } from "node:fs";
import { google } from "googleapis";
import type { AppConfig } from "../config";
import { isRecord } from "../core/guards";
import type { SheetStore } from "../types";
import type { ValuesApi } from "./sheetModel";
import { DryRunSheets, SheetsClient } from "./sheetStore";

export function loadServiceAccountJson(value: string): string {
  const trimmed = value.trim();
  if (trimmed.startsWith("{")) return trimmed;
  if (existsSync(trimmed)) return readFileSync(trimmed, "utf8");
  throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON must be JSON or a path to a JSON file");
}

export function createGoogleValuesApi(sheetId: string, serviceAccountJson: string): ValuesApi {
  const raw = loadServiceAccountJson(serviceAccountJson);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON is not valid JSON");
  }
  if (!isRecord(parsed) || typeof parsed.client_email !== "string" || typeof parsed.private_key !== "string") {
    throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON is missing client_email or private_key");
  }
  const key = parsed.private_key.includes("\\n") ? parsed.private_key.replace(/\\n/g, "\n") : parsed.private_key;
  const auth = new google.auth.JWT({
    email: parsed.client_email,
    key,
    scopes: ["https://www.googleapis.com/auth/spreadsheets"],
  });
  const sheets = google.sheets({ version: "v4", auth });
  return {
    async getValues(tab: string): Promise<string[][]> {
      const response = await sheets.spreadsheets.values.get({
        spreadsheetId: sheetId,
        range: tab,
        valueRenderOption: "FORMATTED_VALUE",
      });
      const values = response.data.values ?? [];
      return values.map((row) => row.map((cell) => (cell === undefined || cell === null ? "" : String(cell))));
    },
    async batchUpdate(writes): Promise<void> {
      if (writes.length === 0) return;
      await sheets.spreadsheets.values.batchUpdate({
        spreadsheetId: sheetId,
        requestBody: {
          valueInputOption: "RAW",
          data: writes.map((write) => ({ range: write.range, values: [[write.value]] })),
        },
      });
    },
  };
}

export function createSheetStore(config: AppConfig): SheetStore {
  if (!config.googleServiceAccountJson || !config.sheetId) {
    if (config.dryRun) return new DryRunSheets();
    throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON and SHEET_ID are required when DRY_RUN=false");
  }
  return new SheetsClient(createGoogleValuesApi(config.sheetId, config.googleServiceAccountJson), config.dryRun);
}
