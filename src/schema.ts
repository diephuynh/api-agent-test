import { z } from "zod";
import { isRecord } from "./core/guards";
import { HTTP_METHODS, type HttpMethod, type TestCase } from "./types";

export function isEnabled(value: unknown): boolean {
  if (value === true || value === 1) return true;
  if (typeof value !== "string") return false;
  const normalized = value.trim().toLowerCase();
  return normalized === "true" || normalized === "yes" || normalized === "1";
}

function asJsonField(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function asText(value: unknown): string {
  if (value === undefined || value === null) return "";
  return String(value).trim();
}

const testCaseSchema = z.object({
  test_id: z.string().refine((value) => /^[A-Za-z0-9._-]+$/.test(value.trim()), {
    message: "must contain only letters, numbers, dots, underscores, and dashes",
  }),
  name: z.string().refine((value) => value.trim().length > 0, { message: "is required" }),
  method: z.preprocess(
    (value) => (typeof value === "string" ? value.trim().toUpperCase() : value),
    z.enum(HTTP_METHODS),
  ),
  url_path: z.string().refine((value) => {
    const trimmed = value.trim();
    if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return /^https?:\/\//i.test(trimmed);
    return trimmed.startsWith("/");
  }, "must be an absolute path or an http(s) URL"),
  headers_json: z.preprocess(
    asJsonField,
    z.string().refine((text) => {
      if (!text.trim()) return true;
      try {
        return isRecord(JSON.parse(text) as unknown);
      } catch {
        return false;
      }
    }, "must be a JSON object"),
  ),
  body_json: z.preprocess(
    asJsonField,
    z.string().refine((text) => {
      if (!text.trim()) return true;
      try {
        JSON.parse(text);
        return true;
      } catch {
        return false;
      }
    }, "must be valid JSON"),
  ),
  expected_status: z.preprocess(
    (value) => (typeof value === "string" ? value.trim() : value),
    z.coerce.number().int().min(100).max(599),
  ),
  expected_field: z.preprocess(asText, z.string()),
  expected_value: z.preprocess((value) => (value === undefined || value === null ? "" : String(value)), z.string()),
  priority: z.preprocess((value) => {
    const text = asText(value);
    return text || "Medium";
  }, z.string()),
  enabled: z.preprocess(isEnabled, z.boolean()),
});

function formatIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.length > 0 ? issue.path.map(String).join(".") : "row";
      return `${path}: ${issue.message}`;
    })
    .join("; ");
}

export function toTestCase(value: z.infer<typeof testCaseSchema>): TestCase {
  return {
    test_id: value.test_id.trim(),
    name: value.name.trim(),
    method: value.method as HttpMethod,
    url_path: value.url_path.trim(),
    headers_json: value.headers_json.trim(),
    body_json: value.body_json.trim(),
    expected_status: value.expected_status,
    expected_field: value.expected_field,
    expected_value: value.expected_value,
    priority: value.priority,
    enabled: value.enabled,
  };
}

export function parseEnabledCases(rows: unknown[]): { cases: TestCase[]; errors: string[] } {
  const cases: TestCase[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();

  rows.forEach((row, index) => {
    const label = isRecord(row) && typeof row.test_id === "string" && row.test_id.trim() ? row.test_id.trim() : `row ${index + 1}`;
    if (!isRecord(row)) {
      errors.push(`${label}: expected an object`);
      return;
    }
    if (!isEnabled(row.enabled)) return;
    const parsed = testCaseSchema.safeParse(row);
    if (!parsed.success) {
      errors.push(`${label}: ${formatIssues(parsed.error)}`);
      return;
    }
    const testCase = toTestCase(parsed.data);
    if (seen.has(testCase.test_id)) {
      errors.push(`${testCase.test_id}: duplicate test_id`);
      return;
    }
    seen.add(testCase.test_id);
    cases.push(testCase);
  });

  return { cases, errors };
}

export function parseTestCase(row: unknown): TestCase {
  const parsed = testCaseSchema.safeParse(row);
  if (!parsed.success) {
    throw new Error(formatIssues(parsed.error));
  }
  return toTestCase(parsed.data);
}
