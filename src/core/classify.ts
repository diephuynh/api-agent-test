import { RETRYABLE_METHODS, type ResultStatus } from "../types";

export type AttemptKind = "pass" | "fail" | "error";

export function isRetryableMethod(method: string): boolean {
  return (RETRYABLE_METHODS as readonly string[]).includes(method.toUpperCase());
}

export function classify(attempts: readonly AttemptKind[]): ResultStatus {
  const last = attempts[attempts.length - 1];
  if (!last) return "ERROR";
  if (last === "pass") return attempts.length > 1 ? "FLAKY" : "PASS";
  if (last === "fail") return "FAIL";
  return "ERROR";
}
