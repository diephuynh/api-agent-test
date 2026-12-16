# API Test Agent

SPEC.md is the source of truth. This file repeats the rules that must not be broken.

## Hard rules

1. Never create a Jira bug unless `approval` is `YES`, `reviewer` is filled and `bug_key` is empty.
2. Code must never write to `approval`, `reviewer` or `review_note`.
3. No secrets in code, logs, sheets or reports. Read them from environment variables.
4. Mask `Authorization`, cookies, tokens, emails and phone numbers in saved responses.
5. Refuse to run if `BASE_URL` is not in `ALLOWED_HOSTS`.
6. Retry only GET, HEAD and OPTIONS.
7. Every command must be safe to run twice.
8. Support `DRY_RUN=true`: log intended writes to Sheets, Slack, Jira and Confluence without sending them.

## Commands

| Script | Does |
|--------|------|
| `npm run test:api` | fetchCases, Playwright, publishResults, report. Publish and report run even when tests fail. |
| `npm run sync:approvals` | syncApprovals, then refresh the Confluence report for each run that was linked. |
| `npm run test:unit` | Vitest. External APIs are mocked. |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run import:swagger -- <spec> [out.json]` | Turn an OpenAPI 3 or Swagger 2 file into test cases. |
| `npm run sample:server` | Serve the local sample API on `http://127.0.0.1:4010`. |

## Where to change things

- Case shape and validation: `src/schema.ts`
- Request, retry, and classification: `src/core/execute.ts`, `src/core/classify.ts`
- Masking: `src/core/mask.ts`
- Sheet writes: `src/clients/sheetModel.ts` and `src/clients/sheetStore.ts`
- Jira: `src/clients/jira.ts` and `src/jobs/syncApprovals.ts`
- Confluence: `src/clients/confluence.ts` and `src/core/reportModel.ts`
- Swagger import: `src/swagger/importOpenApi.ts`
- Sample API: `sample/openapi.yaml` and `src/sample/server.ts`

Replace `sample/openapi.yaml` with the real spec, run `npm run import:swagger`, review the cases, then either point `CASES_FILE` at that JSON or paste the rows into the `TestCases` sheet.
