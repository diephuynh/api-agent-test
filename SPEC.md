# SPEC: API Test Agent

This file is the source of truth for the coding agent. Build **one phase at a time** and stop after each phase so I can review.

## 1. Goal
Run API tests defined in Google Sheets, save results, alert Slack, create Jira bugs **only after human approval**, and publish a Confluence report.

## 2. Stack
- Node.js (current LTS), TypeScript strict mode
- Playwright Test (API testing with the `request` fixture)
- `googleapis` (Sheets, service account), `zod` (config and row validation)
- Slack incoming webhook, Jira Cloud REST API v3, Confluence Cloud REST API v2
- GitHub Actions for scheduling
- Vitest for unit tests
- Use the latest stable package versions and commit the lockfile

## 3. Hard rules
1. Never create a Jira bug unless `approval` is `YES`, `reviewer` is filled and `bug_key` is empty.
2. Code must never write to `approval`, `reviewer` or `review_note`.
3. No secrets in code, logs, sheets or reports. Read them from environment variables.
4. Mask `Authorization`, cookies, tokens, emails and phone numbers in saved responses.
5. Refuse to run if `BASE_URL` is not in `ALLOWED_HOSTS`.
6. Retry only GET, HEAD and OPTIONS.
7. Every command must be safe to run twice.
8. Support `DRY_RUN=true`: log intended writes to Sheets, Slack, Jira and Confluence without sending them.

## 4. Project structure
```text
.
├── AGENTS.md
├── SPEC.md
├── .env.example
├── .gitignore
├── package.json
├── tsconfig.json
├── playwright.config.ts
├── .github/workflows/
│   ├── api-tests.yml
│   └── approval-sync.yml
├── src/
│   ├── config.ts
│   ├── types.ts
│   ├── clients/        # sheets, slack, jira, confluence
│   ├── core/           # evaluate, mask, classify
│   └── jobs/           # fetchCases, publishResults, syncApprovals, report
├── tests/api/          # data-driven Playwright spec
└── tests/unit/
```

## 5. Data contract
Tab `TestCases`: `test_id, name, method, url_path, headers_json, body_json, expected_status, expected_field, expected_value, priority, enabled`

Tab `Results`: `result_key, run_id, test_id, executed_at, result, actual_status, failure_reason, response_snippet, approval, reviewer, review_note, bug_key, bug_url`

- `result_key` = `run_id:test_id`
- `result` = `PASS | FAIL | FLAKY | ERROR`
- Find columns by header name, never by position.

## 6. Behavior
- `fetchCases`: read enabled rows, validate with zod, write `.tmp/cases.json`. Report invalid rows and fail the run.
- Playwright spec: read `.tmp/cases.json` and generate one test per case. Check status, then `expected_field` (dot path) equals `expected_value`.
- Classify: passed = `PASS`; passed after retry = `FLAKY`; assertion failed = `FAIL`; timeout or network failure = `ERROR`.
- `publishResults`: upsert rows by `result_key`. Send one Slack message per `FAIL` or `ERROR`; above 10 failures, send one summary instead.
- `syncApprovals`: for each eligible row, search Jira (`/rest/api/3/search/jql`) for an open bug labelled `tc-<test_id>`. Comment if found, else create. Description uses Atlassian Document Format. Save `bug_key` and `bug_url`, then notify Slack.
- `report`: create or update one Confluence page per `run_id` with totals, pass rate, failures and Jira links.

## 7. Configuration (`.env.example`)
```bash
BASE_URL=
ALLOWED_HOSTS=
API_TOKEN=
GOOGLE_SERVICE_ACCOUNT_JSON=
SHEET_ID=
SLACK_WEBHOOK_URL=
ATLASSIAN_SITE=
ATLASSIAN_EMAIL=
ATLASSIAN_API_TOKEN=
JIRA_PROJECT_KEY=
CONFLUENCE_SPACE_ID=
CONFLUENCE_PARENT_ID=
DRY_RUN=true
```

## 8. Commands (`package.json`)
| Script | Does |
|--------|------|
| `test:api` | fetchCases, Playwright, publishResults, report (publish and report run even when tests fail) |
| `sync:approvals` | syncApprovals, report |
| `test:unit` | Vitest |
| `typecheck` | `tsc --noEmit` |

## 9. CI
- `api-tests.yml`: run on merge to `main` or `master` when the API sample, runner, or tests change; also manual dispatch, a daily schedule, and `repository_dispatch` type `api-change`. Upload the Playwright HTML report as an artifact.
- `approval-sync.yml`: manual dispatch and every 15 minutes; use a `concurrency` group so only one run is active.
- All credentials come from GitHub Secrets.

## 10. Phases and acceptance criteria
| Phase | Build | Done when |
|-------|-------|-----------|
| 1 | Scaffold, config, types, `AGENTS.md` | `typecheck` passes |
| 2 | Sheets client, fetchCases, Playwright spec | Sample cases run locally |
| 3 | Evaluate, classify, mask, publishResults, Slack | Unit tests pass; dry run shows correct writes |
| 4 | Jira and syncApprovals | Unit tests prove no bug without approval and no duplicates |
| 5 | Confluence report | Re-running updates the same page |
| 6 | GitHub Actions, `README.md` setup guide | A manual workflow run succeeds |

## 11. Instructions for the coding agent
- In phase 1, write `AGENTS.md` containing the hard rules in section 3 and the commands in section 8.
- After each phase, run `typecheck` and `test:unit`, list the changed files, then stop.
- Mock all external APIs in unit tests.
- If something here is unclear or an API differs from this spec, ask before guessing.
