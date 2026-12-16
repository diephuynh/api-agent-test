export interface ApprovalRow {
  approval?: string;
  reviewer?: string;
  bug_key?: string;
  test_id?: string;
  result_key?: string;
}

/** A bug may be created only when a person approved it and no bug is linked yet. */
export function isEligibleForBug(row: ApprovalRow): boolean {
  return (
    (row.approval ?? "").trim().toUpperCase() === "YES" &&
    (row.reviewer ?? "").trim().length > 0 &&
    (row.bug_key ?? "").trim().length === 0 &&
    (row.test_id ?? "").trim().length > 0 &&
    (row.result_key ?? "").trim().length > 0
  );
}
