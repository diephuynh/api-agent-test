# API Test Agent

API Test Agent runs a data-driven API suite with Playwright, records every result, and publishes a report. Cases come from a Google Sheet or a JSON file. Each run writes the Results sheet, posts one Slack summary, and creates or updates a Confluence page. A Jira bug is opened only after a person approves that row.

The runner uses the Playwright Test API request fixture. It does not launch a browser.

A short introduction for Dev, QA, PM, Web, and Mobile is in [INTRO.md](INTRO.md). QA maintains cases, reviews failures, and approves bugs in [QA.md](QA.md). Product behavior is in this file. `SPEC.md` is the build contract.

## How a run works

`npm run test:api` always follows the same path. Publishing still runs when cases fail.

1. Load configuration and refuse the run when `BASE_URL` is not an allowed host.
2. Read enabled cases from `CASES_FILE` or the `TestCases` sheet and write `.tmp/cases.json`.
3. Playwright sends one request per case through `request.fetch`.
4. Classify the outcome, mask secrets in the saved response, and upsert the Results sheet.
5. Post one Slack summary for the run.
6. Create or update the Confluence page `API Test Report <run_id>`.

A second run with the same `RUN_ID` updates the same result rows and the same Confluence page.

## Playwright

Playwright is the HTTP client and the test runner. `playwright.config.ts` sets this contract:

| Setting | Value |
|---------|--------|
| Test directory | `tests/api` |
| Fixture | `request` only. No browser project is configured. |
| Workers | 1, in order |
| Playwright retries | 0. The agent retries `GET`, `HEAD`, and `OPTIONS` once. |
| Test timeout | 30 seconds |
| Reporters | List output, plus an HTML report in `playwright-report` |
| Trace | Off |

`tests/api/api.spec.ts` reads `.tmp/cases.json` and generates one test per case. The spec checks the status code, then checks that `expected_field` equals `expected_value`. A `FAIL` or `ERROR` fails that Playwright test after the execution record is saved. `FLAKY` stays green in Playwright because the safe retry passed.

Open the HTML report locally:

```bash
npx playwright show-report
```

GitHub Actions uploads that same folder as the `playwright-report` artifact. CI sets `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1` because the suite never needs a browser binary.

## Quick start

Requires Node.js 22 or newer.

```bash
cp .env.example .env
npm install
npm run sample:server
```

In a second terminal:

```bash
npm run test:api
```

`.env.example` targets the sample API at `http://127.0.0.1:4010` and reads `sample/cases.json`. `DRY_RUN=true`, so Sheets, Slack, Jira, and Confluence writes are logged with a `[dry-run]` prefix and are not sent. The sample server returns the same responses on every run.

## Test cases

A case is one HTTP call and one assertion.

| Field | Meaning |
|-------|---------|
| `test_id` | Stable id, used in `result_key` and the Jira label `tc-<test_id>`. |
| `name` | Human-readable name. |
| `method` | HTTP method. |
| `url_path` | Path joined to `BASE_URL`. |
| `headers_json` | JSON object of request headers. |
| `body_json` | Raw request body. JSON bodies are sent as `application/json`. |
| `expected_status` | Expected status code. |
| `expected_field` | Dot path into the response. `data.0.id` reads the first array item. |
| `expected_value` | Value that field must equal. |
| `priority` | Informational label such as `High` or `Medium`. |
| `enabled` | `TRUE`, `true`, `yes`, or `1`. Other values skip the row. |

Duplicate `test_id` values fail the run. Invalid rows are reported and the run stops before Playwright starts.

Bring in an OpenAPI 3 or Swagger 2 document:

```bash
npm run import:swagger -- path/to/your-openapi.yaml sample/cases.json
```

The importer creates one case per operation from the success response, or from the first response when there is no 2xx. It uses the first example field it can find. Review the JSON before you run it. Point `CASES_FILE` at that file, or paste the rows into the `TestCases` sheet and clear `CASES_FILE`.

`sample/openapi.yaml` is a local stand-in. Replace it with the real specification when you are ready.

## Google Sheet

Create two tabs and share the spreadsheet with the service account email as an Editor.

**TestCases:** `test_id`, `name`, `method`, `url_path`, `headers_json`, `body_json`, `expected_status`, `expected_field`, `expected_value`, `priority`, `enabled`

**Results:** `result_key`, `run_id`, `test_id`, `executed_at`, `result`, `actual_status`, `failure_reason`, `response_snippet`, `approval`, `reviewer`, `review_note`, `bug_key`, `bug_url`

Columns are found by header name. `result_key` is `run_id:test_id`.

`approval`, `reviewer`, and `review_note` belong to people. The agent never writes those three columns.

When `CASES_FILE` is set, the sheet is not used for cases. Clear it to read the `TestCases` tab. `GOOGLE_SERVICE_ACCOUNT_JSON` may be inline JSON or a path to the key file.

## Results

| Result | Meaning |
|--------|---------|
| `PASS` | Status and field checks passed on the first attempt. |
| `FLAKY` | A `GET`, `HEAD`, or `OPTIONS` request failed once, then passed on the single retry. |
| `FAIL` | The response did not match the expected status or field. |
| `ERROR` | The request timed out or the connection failed. |

Saved snippets mask `Authorization` headers, cookies, tokens, email addresses, and phone numbers. `POST`, `PUT`, `PATCH`, and `DELETE` are not retried.

## Slack, Jira, and Confluence

Slack receives one summary per run: pass rate, counts, up to 10 failure lines, and the sheet link. Further failures stay in the Results sheet. Response bodies are not posted to Slack.

Jira is a separate step.

1. A reviewer types `YES` or `NO` in `approval`.
2. For a bug, the reviewer also fills `reviewer`.
3. `npm run sync:approvals` selects rows where `approval` is `YES`, `reviewer` is filled, and `bug_key` is empty.
4. It searches Jira for an open bug labelled `tc-<test_id>`. An existing bug receives a comment. Otherwise a Bug is created in `JIRA_PROJECT_KEY`.
5. `bug_key` and `bug_url` are written back, Slack is notified, and the Confluence page for that run is refreshed.

The Jira project must have an issue type named `Bug`. The Atlassian site must have the Confluence app installed. `CONFLUENCE_SPACE_ID` is the numeric space id. `CONFLUENCE_PARENT_ID` is optional; when set, the report is created under that page. Re-running the report for the same `run_id` updates the page and increments its version.

Set `DRY_RUN=false` only when those writes should be sent. An empty `DRY_RUN` stays in dry-run mode.

## Configuration

Copy `.env.example` to `.env`. Do not commit `.env`.

| Variable | Purpose |
|----------|---------|
| `BASE_URL` | API origin. `http` or `https`, with no username or password. The host must be listed in `ALLOWED_HOSTS`. |
| `ALLOWED_HOSTS` | Comma-separated hosts. `127.0.0.1` allows any port on that host. |
| `API_TOKEN` | Optional bearer token added when a case does not set `Authorization`. |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | Service account JSON, or a path to that file. |
| `SHEET_ID` | Spreadsheet id. |
| `SLACK_WEBHOOK_URL` | Incoming webhook for one channel. Each run posts a single summary there. |
| `ATLASSIAN_SITE` | Site host, such as `your-domain.atlassian.net`. |
| `ATLASSIAN_EMAIL` | Atlassian account email. |
| `ATLASSIAN_API_TOKEN` | API token for Jira and Confluence. |
| `JIRA_PROJECT_KEY` | Project key. The project needs an issue type named Bug. |
| `CONFLUENCE_SPACE_ID` | Numeric space id. The site must have the Confluence app, not only Jira. |
| `CONFLUENCE_PARENT_ID` | Optional parent page id from that space. |
| `DRY_RUN` | `true` or `false`. Defaults to `true`. |
| `CASES_FILE` | Optional JSON file of cases. When set, the TestCases tab is not read. |
| `RUN_ID` | Optional. Reuse it to upsert the same result rows and Confluence page. |
| `RETRY_DELAY_MS` | Delay before the single retry of `GET`, `HEAD`, and `OPTIONS`. Default `1000`. |

## Commands

| Command | What it does |
|---------|----------------|
| `npm run test:api` | Load cases, run Playwright, publish results, publish the report. Publish and report still run when tests fail. |
| `npm run sync:approvals` | Link approved rows to Jira, then refresh the Confluence report for each run that was linked. |
| `npm run test:unit` | Vitest. External APIs are mocked. |
| `npm run typecheck` | `tsc --noEmit`. |
| `npm run import:swagger -- <file> [out.json]` | Convert OpenAPI 3 or Swagger 2 into cases. |
| `npm run sample:server` | Serve the sample API on `http://127.0.0.1:4010`. |

## Continuous integration

Two workflows live in `.github/workflows`.

**API tests** starts the sample API, then runs `npm run test:api`, when a merge to `main` or `master` changes `sample/`, `src/`, `tests/`, the package files, or the workflow itself. It also runs on demand, every day at 06:00 UTC, and when another repository sends a `repository_dispatch` event named `api-change`. The Playwright HTML report is uploaded even when cases fail. The GitHub job is red when Playwright exits non-zero, after the sheet, Slack, and Confluence publish steps have run.

**Approval sync** runs on demand and every 15 minutes. A concurrency group keeps a single sync active so two runs cannot create the same bug.

Store the configuration variables as Actions secrets. Leave `DRY_RUN` unset, or set it to `true`, until publishes should be real. Set `DRY_RUN` to `false` to publish. `CASES_FILE` is an optional Actions variable. Leave it empty to read the sheet.

An API repository can start the suite after its own merge:

```bash
gh api repos/diephuynh/api-agent-test/dispatches -f event_type=api-change
```

## Repository layout

| Path | Role |
|------|------|
| `tests/api/api.spec.ts` | Playwright spec. One test per prepared case. |
| `playwright.config.ts` | Runner settings for the API suite. |
| `src/cli.ts` | `test:api`, `sync:approvals`, and `import:swagger`. |
| `src/core/execute.ts` | Request, the safe-method retry, and classification input. |
| `src/core/mask.ts` | Masking for saved responses and Slack text. |
| `src/jobs/publishResults.ts` | Results upsert and the Slack summary. |
| `src/jobs/syncApprovals.ts` | Approval gate and Jira linking. |
| `src/core/reportModel.ts` | Confluence report content. |
| `src/swagger/importOpenApi.ts` | OpenAPI and Swagger import. |
| `sample/` | Sample specification, cases, and the local API. |
| `tests/unit/` | Vitest. External services are mocked. |

## Operating rules

- A Jira bug is created only when `approval` is `YES`, `reviewer` is filled, and `bug_key` is empty.
- Secrets stay in environment variables. They are not written into code, logs, sheets, or reports.
- `BASE_URL` must be an `http` or `https` URL whose host is in `ALLOWED_HOSTS`.
- Commands are safe to run twice. Repeated publishes update the same result row and the same report page.
