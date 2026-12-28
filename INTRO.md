# API Test Agent — team introduction

This page is for Dev, QA, PM, Web, and Mobile. It explains what the agent does, who does what, and the steps from a first run to a Jira bug. Setup details live in [README.md](README.md). Day-to-day case work lives in [QA.md](QA.md).

## What it is

API Test Agent checks an HTTP API. Each test case is one request and one expected result: a status code, and optionally one field in the JSON body.

It then:

1. Runs the enabled cases with Playwright.
2. Saves every result to a Google Sheet.
3. Posts one Slack summary for the run.
4. Creates or updates a Confluence report.
5. Opens a Jira bug only after a person types `YES` and a reviewer name.

Playwright sends HTTP requests. It does not open a browser, click a page, or drive a phone.

## Why Web and Mobile teams care

Web and Mobile apps call the same API. When a screen breaks, the cause is often an API change: a missing field, a new status code, or a create call that no longer returns the id the app stores.

This agent checks that contract before or after a merge:

| Team | What you use it for |
|------|---------------------|
| API / backend Dev | Confirm a merge did not break status codes or response fields. |
| Web Dev | See whether login, list, create, or error responses still match what the UI expects. |
| Mobile Dev | Same checks for the endpoints the app calls. A 404 or a changed `data.id` is visible here first. |
| QA | Add cases, read `FAIL` and `ERROR`, and approve a real bug. |
| PM | Read the Slack summary and the Confluence report. Pass rate and open failures are enough for a status check. |

UI tests still belong to Web and Mobile. This agent answers: did the API return what those apps need?

## Who does what

| Role | Does | Does not |
|------|------|----------|
| QA | Write and enable cases. Review failures. Type `YES` or `NO`. | Paste tokens or personal data into the sheet. |
| Reviewer | Fill `reviewer` when `approval` is `YES`. | Ask the agent to file a bug with an empty reviewer. |
| Dev | Fix the API, or tell QA the case expectation is wrong. | Edit old Results rows to hide a failure. |
| PM | Read Slack and Confluence after a run. | Approve bugs unless you are the named reviewer. |
| Agent | Run, record, mask, publish, and sync approved bugs. | Write `approval`, `reviewer`, or `review_note`. Create a bug without `YES`. |

## The flow

```text
Cases (Sheet or JSON)
        |
        v
   Playwright HTTP run
        |
        +--> Results sheet
        +--> Slack summary
        +--> Confluence report
        |
        v
   Person types YES + reviewer
        |
        v
   Jira bug (or a comment on the open bug)
```

A failed case does not create a Jira bug by itself. A person decides first.

## Step by step

### 1. Know where the cases live

Day-to-day cases are rows on the `TestCases` tab of the Google Sheet. One row is one HTTP call.

A local or sample run can use a JSON file instead. The sample suite is `sample/cases.json`: health, get user, list users, create user, missing user, and the second user in the list.

To read the sheet, `CASES_FILE` must be empty. When `CASES_FILE` is set, that file replaces the sheet for the run.

### 2. Try the sample locally

You need Node.js 22 or newer.

```bash
cp .env.example .env
npm install
npm run sample:server
```

In a second terminal:

```bash
npm run test:api
```

`.env.example` points at the sample API on `http://127.0.0.1:4010` and keeps `DRY_RUN=true`. Dry run logs the Sheet, Slack, Jira, and Confluence writes and does not send them. Set `DRY_RUN=false` only when the team should see a real report.

The sample server must be running, or every case becomes `ERROR`.

### 3. Read the result

| Result | Meaning | What to do |
|--------|---------|------------|
| `PASS` | Status and field matched on the first try. | None. |
| `FLAKY` | A `GET`, `HEAD`, or `OPTIONS` failed once, then passed on the single retry. | Watch for a repeat. Writes are never retried. |
| `FAIL` | The status or field did not match. | Decide whether the API or the case is wrong. |
| `ERROR` | The request timed out or the connection failed. | Check the host, the allow list, and whether the service is up. |

Where to look, in this order:

1. Slack — one summary: pass rate, counts, up to 10 failure lines, and the sheet link.
2. Results tab — `result_key` is `run_id:test_id`. The masked response is in `response_snippet`.
3. Confluence — page title `API Test Report <run_id>`.
4. Playwright HTML report — `playwright-report` locally, or the `playwright-report` artifact on GitHub.

Saved snippets mask `Authorization`, cookies, tokens, email addresses, and phone numbers. Response bodies stay in the sheet. They are not posted to Slack.

### 4. Approve a bug

On the failed Results row:

1. Type `YES` or `NO` in `approval`.
2. If the answer is `YES`, type the reviewer name in `reviewer`.
3. Use `review_note` for context the bug should keep.
4. Leave `bug_key` and `bug_url` empty.

Then either wait for **Approval sync** (every 15 minutes, and after **API tests** finishes) or run:

```bash
npm run sync:approvals
```

The sync creates one Jira Bug labelled `tc-<test_id>`, or comments on the open bug that already has that label. It writes `bug_key` and `bug_url`, notifies Slack, and refreshes the Confluence page.

Do not type `YES` for a wrong test expectation. Fix the case and run again.

### 5. Add a case when the API changes

On `TestCases`, add a new `test_id`. Do not reuse an id.

| Column | Enter |
|--------|--------|
| `method` | `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, or `OPTIONS` |
| `url_path` | Path only, such as `/users/1`. The host comes from `BASE_URL`. |
| `expected_status` | `200`, `201`, `404`, and so on |
| `expected_field` | Dot path, such as `data.0.id`. Empty means status only. |
| `expected_value` | The text that field must equal |
| `enabled` | `TRUE` to run the row |

If the API has an OpenAPI 3 or Swagger 2 file, import a draft and then edit it:

```bash
npm run import:swagger -- path/to/openapi.yaml cases/draft.json
```

Review every generated row. The importer guesses one field from the specification. It does not know the product rule.

### 6. After a developer merges an API change

A merge to `main` that changes the sample API, the runner, or the tests starts **API tests**. Another repository can start the same workflow after its own deploy:

```bash
gh api repos/diephuynh/api-agent-test/dispatches -f event_type=api-change
```

Then check GitHub, Slack, the Results tab, Confluence, and any failure that needs `YES` and a reviewer.

The daily run is 06:00 UTC.

## Rules that apply to every team

- A Jira bug is created only when `approval` is `YES`, `reviewer` is filled, and `bug_key` is empty.
- The agent never writes `approval`, `reviewer`, or `review_note`.
- Secrets stay in `.env` locally and in GitHub Actions secrets in CI. They are not written into cases, sheets, logs, or reports.
- `BASE_URL` must be an allowed host. The run refuses any other host.
- Commands are safe to run twice. A second publish updates the same result row and the same Confluence page.
- `DRY_RUN=true` (the default) does not send Sheet, Slack, Jira, or Confluence writes.

## Where to go next

| Need | File |
|------|------|
| Install, configure, and run | [README.md](README.md) |
| Add cases, read results, approve bugs | [QA.md](QA.md) |
| Build contract and hard rules | [SPEC.md](SPEC.md) |
| Sample API and sample cases | `sample/openapi.yaml`, `sample/cases.json` |
