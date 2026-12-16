# API Test Agent

Runs API checks from a sheet or a local case file, saves PASS / FAIL / FLAKY / ERROR, alerts Slack, and opens a Jira bug only after a person types `YES` and their name. A Confluence page is created per run and updated when you run the command again.

## Quick start with the sample API

```bash
cp .env.example .env
npm install
npm run sample:server
```

In a second terminal:

```bash
npm run test:api
```

`.env.example` points at `http://127.0.0.1:4010` and `sample/cases.json`. `DRY_RUN=true`, so Sheets, Slack, Jira, and Confluence writes are printed with a `[dry-run]` prefix and are not sent. The sample server is deterministic: running the suite again hits the same responses.

`sample/openapi.yaml` is a stand-in. Replace it with your spec:

```bash
npm run import:swagger -- path/to/your-openapi.yaml sample/cases.json
```

Review the generated cases before you run them. The importer builds one check per operation from the success response (or the first response when there is no 2xx), using the first example field it can find.

## Google Sheet

Create two tabs and share the sheet with the service account email.

**TestCases:** `test_id`, `name`, `method`, `url_path`, `headers_json`, `body_json`, `expected_status`, `expected_field`, `expected_value`, `priority`, `enabled`

**Results:** `result_key`, `run_id`, `test_id`, `executed_at`, `result`, `actual_status`, `failure_reason`, `response_snippet`, `approval`, `reviewer`, `review_note`, `bug_key`, `bug_url`

`enabled` accepts `TRUE`, `true`, `yes`, or `1`. Leave `approval`, `reviewer`, and `review_note` for people. The agent never writes those three columns. `result_key` is `run_id:test_id`, so a repeated run with the same `RUN_ID` updates the same rows.

To read the sheet instead of `sample/cases.json`, set `SHEET_ID` and `GOOGLE_SERVICE_ACCOUNT_JSON` (one-line JSON, or a path to the file) and remove `CASES_FILE`.

## Approval

1. `npm run test:api` writes results and sends one Slack message per `FAIL` or `ERROR`. More than 10 failures produce a single summary.
2. A reviewer types `YES` or `NO` in `approval`, and fills `reviewer` for a real bug.
3. `npm run sync:approvals` searches Jira for an open bug labelled `tc-<test_id>`. It comments on that bug when one exists, and creates one when it does not. Then it stores `bug_key` and `bug_url`.
4. The Confluence page for that `run_id` is updated in place.

Set `DRY_RUN=false` only when those writes should really happen. An empty `DRY_RUN` stays in dry-run mode.

## Configuration

| Variable | Purpose |
|----------|---------|
| `BASE_URL` | API origin. The host must be listed in `ALLOWED_HOSTS` or the run stops. |
| `ALLOWED_HOSTS` | Comma-separated hosts. `127.0.0.1` allows any port on that host. |
| `API_TOKEN` | Optional bearer token added when a case does not set `Authorization`. |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | Service account JSON or a path to it. |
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
| `RUN_ID` | Optional. Set it to upsert the same result rows on a second run. |
| `RETRY_DELAY_MS` | Delay before the single retry of GET, HEAD, and OPTIONS. Default `1000`. |

`BASE_URL` must be `http` or `https` and must not contain a username or password. Saved responses mask authorization headers, cookies, tokens, emails, and phone numbers.

## Commands

| Command | What it does |
|---------|----------------|
| `npm run test:api` | Load cases, run Playwright, publish results, publish the report. Publish and report still run when tests fail. |
| `npm run sync:approvals` | Link approved rows to Jira, then update those run reports. |
| `npm run test:unit` | Unit tests. External APIs are mocked. |
| `npm run typecheck` | Typecheck. |
| `npm run import:swagger -- <file> [out.json]` | Convert OpenAPI 3 or Swagger 2 into cases. |
| `npm run sample:server` | Start the sample API. |

## GitHub Actions

`API tests` runs when a merge lands on `main` or `master` and changes the API sample, the runner, or the tests. It also runs on demand, daily at 06:00 UTC, and when another repository sends a `repository_dispatch` event named `api-change`. Each run executes `npm run test:api`, which writes the sheet, posts the Slack summary, and creates or updates the Confluence report, then uploads the Playwright HTML report. The job stays red when cases fail, after those reports are sent. `Approval sync` runs on demand and every 15 minutes, with a concurrency group so only one sync is active.

From the API repository, after the merge workflow:

```bash
gh api repos/<owner>/api-test-agent/dispatches -f event_type=api-change
```

Put the variables above in GitHub Actions secrets. Leave `DRY_RUN` unset, or set the secret to `true`, until you want real writes. Set the `DRY_RUN` secret to `false` to publish. `CASES_FILE` is an optional Actions variable; leave it empty to read the sheet.

The Jira project must contain an issue type named `Bug`. Confluence pages are titled `API Test Report <run_id>`. A second report for the same run updates that page and increments its version.

## Result meanings

| Result | Meaning |
|--------|---------|
| `PASS` | Status and field checks passed on the first attempt. |
| `FLAKY` | A GET, HEAD, or OPTIONS check passed on the second attempt. |
| `FAIL` | The response did not match the expected status or field. |
| `ERROR` | The request timed out or the connection failed. |
