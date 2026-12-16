# QA guide

This is the file the QA team keeps current. Add a case here when the API changes, review the run, and approve a bug only when a person has decided it is real.

Day-to-day work uses the Google Sheet. The JSON file is for a local or sample run. Secrets stay in `.env` and in GitHub Actions secrets. Do not paste tokens, emails, or phone numbers into cases, sheets, or this file.

## Add or update a case

Use the `TestCases` tab. One row is one HTTP call.

| Column | What to enter |
|--------|----------------|
| `test_id` | A stable id, such as `TC006`. Do not reuse an id. |
| `name` | What the check proves, in plain language. |
| `method` | `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, or `OPTIONS`. |
| `url_path` | Path only, such as `/users/1`. The host comes from `BASE_URL`. |
| `headers_json` | A JSON object. `{}` or an empty cell when there are no extra headers. |
| `body_json` | Raw body. Empty for requests with no body. |
| `expected_status` | The status the API should return, such as `200` or `404`. |
| `expected_field` | Dot path to check. `data.0.id` is the first item in `data`. Leave empty to check status only. |
| `expected_value` | The text that field must equal. |
| `priority` | `High`, `Medium`, or `Low`. This is a label for the reviewer. |
| `enabled` | `TRUE` to run the row. Any other value skips it. |

A local case looks like this:

```json
{
  "test_id": "TC001",
  "name": "Health check",
  "method": "GET",
  "url_path": "/health",
  "headers_json": "{\"Accept\":\"application/json\"}",
  "body_json": "",
  "expected_status": 200,
  "expected_field": "status",
  "expected_value": "ok",
  "priority": "High",
  "enabled": true
}
```

When the API ships a new operation, import a draft and then edit it:

```bash
npm run import:swagger -- path/to/openapi.yaml cases/draft.json
```

Review every generated row before you enable it. The importer guesses one field from the specification. It does not know the business rule.

To run the sheet, clear `CASES_FILE`. A set `CASES_FILE` replaces the `TestCases` tab for that run.

## Run and read the result

Local sample:

```bash
npm run sample:server
npm run test:api
```

`DRY_RUN=true` prints the sheet, Slack, and Confluence writes and does not send them. Set `DRY_RUN=false` when the team should see the report.

| Result | What QA does |
|--------|----------------|
| `PASS` | No action. |
| `FLAKY` | A safe read passed on the second try. Watch for a repeat. `POST` and other writes are never retried. |
| `FAIL` | The status or field did not match. Decide whether the API or the case is wrong. |
| `ERROR` | The call did not complete. Check `BASE_URL`, the host allow list, and whether the service is up. |

The Results tab stores `result_key` as `run_id:test_id`. Slack gets one summary for the run, with at most 10 failure lines. The full evidence stays in `response_snippet`, with tokens, emails, and phone numbers masked.

The Confluence page is titled `API Test Report <run_id>`. The Playwright HTML report is `playwright-report`, or the `playwright-report` artifact on GitHub.

## Approve a bug

On the failed Results row:

1. Type `YES` or `NO` in `approval`.
2. When the answer is `YES`, type your name in `reviewer`.
3. Use `review_note` for context the bug should keep.
4. Leave `bug_key` and `bug_url` empty. The sync fills them.

Then run:

```bash
npm run sync:approvals
```

The sync creates one Jira Bug labelled `tc-<test_id>`, or comments on the open bug that already has that label. It writes `bug_key` and `bug_url`, posts the link to Slack, and updates the Confluence page. Running it again does not create a second bug for a row that already has `bug_key`.

Do not type `YES` for a wrong test expectation. Fix the case and run again instead.

## After a developer merges an API change

A merge to `main` that changes the sample API, the runner, or the tests starts the **API tests** workflow. Another repository can start the same workflow after its own deploy:

```bash
gh api repos/diephuynh/api-agent-test/dispatches -f event_type=api-change
```

QA then checks, in this order:

1. The GitHub job and the Playwright artifact.
2. The Slack summary.
3. New rows on the Results tab.
4. The Confluence page for that `run_id`.
5. Failures that need `YES` and a reviewer.

The daily run is 06:00 UTC. **Approval sync** also runs every 15 minutes, so a `YES` entered in the sheet is picked up without a manual command. One sync runs at a time.

## What to edit, and what to leave alone

| Change | Where |
|--------|--------|
| A new or updated API check | `TestCases` sheet, or the JSON file named by `CASES_FILE` |
| A sample contract | `sample/openapi.yaml`, then re-import |
| Expected status or field | The case row. Do not change old Results rows to hide a failure. |
| Approve or reject a bug | `approval`, `reviewer`, and `review_note` on the Results row |
| Host, token, sheet, Slack, Jira, Confluence | `.env` locally, GitHub Actions secrets in CI |

The agent never writes `approval`, `reviewer`, or `review_note`. Those columns stay with QA.
