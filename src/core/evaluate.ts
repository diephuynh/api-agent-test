import { isRecord } from "./guards";

export function getByPath(value: unknown, path: string): unknown {
  if (!path) return undefined;
  let current: unknown = value;
  for (const part of path.split(".")) {
    if (Array.isArray(current)) {
      if (!/^\d+$/.test(part)) return undefined;
      current = current[Number(part)];
      continue;
    }
    if (!isRecord(current) || !(part in current)) return undefined;
    current = current[part];
  }
  return current;
}

export interface EvaluationInput {
  status: number | null;
  body: unknown;
  expectedStatus: number;
  expectedField: string;
  expectedValue: string;
}

export interface Evaluation {
  ok: boolean;
  reasons: string[];
}

export function evaluate(input: EvaluationInput): Evaluation {
  const reasons: string[] = [];
  if (input.status !== input.expectedStatus) {
    reasons.push(`status ${input.status ?? "none"}, expected ${input.expectedStatus}`);
  }
  if (input.expectedField) {
    const actual = getByPath(input.body, input.expectedField);
    if (String(actual) !== String(input.expectedValue)) {
      reasons.push(`${input.expectedField} = ${String(actual)}, expected ${input.expectedValue}`);
    }
  }
  return { ok: reasons.length === 0, reasons };
}
