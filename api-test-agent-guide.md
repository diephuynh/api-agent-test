# API Test Agent with Human-Approved Bugs

The implemented runner is Playwright, documented in [README.md](README.md). Day-to-day QA work is in [QA.md](QA.md). This guide is the original design note.



The agent does the repetitive work: run tests, record results, alert the team, log bugs and publish reports. A person makes one decision: **is this a real bug?**

## 1. The flow in eight steps

| # | Step | Tool | Who |
|---|------|------|-----|
| 1 | Store API test cases | Google Sheets | QA |
| 2 | Run an HTTP test for every row | n8n (or Playwright / Postman) | Agent |
| 3 | Save PASS / FAIL results | Google Sheets | Agent |
| 4 | Alert on every failed test | Slack | Agent |
| 5 | **Type YES to approve a bug** | Google Sheets | **Human** |
| 6 | Create and link the bug | Jira | Agent |
| 7 | Save the bug key (e.g. `BUG-15`) | Google Sheets | Agent |
| 8 | Publish the report or dashboard | Confluence | Agent |

## 2. Choose a runner

| Option | Code needed | Best for |
|--------|-------------|----------|
| **A. n8n HTTP Request node** | Very little | Starting out, simple status and field checks |
| **B. Postman collection + Newman in CI** | Low | Teams that already have collections |
| **C. Playwright API tests in CI** | Code | Chained flows, complex assertions, traces |

Start with A. Google Sheets cannot run Playwright by itself, so B and C need a CI job (e.g. GitHub Actions) that writes results back to the sheet.

## 3. Architecture

```mermaid
flowchart LR
    subgraph Data["Google Sheets"]
        TC[("TestCases")]
        RES[("Results")]
    end
    subgraph Agent["Orchestrator (n8n)"]
        W1["WF1: Run and evaluate"]
        W2["WF2: Approval to bug"]
        W3["WF3: Report"]
    end
    TRG["Schedule / Deploy webhook"] --> W1
    TC --> W1
    W1 <--> API["API under test (staging)"]
    W1 --> RES
    W1 --> SL["Slack"]
    QA(["QA reviewer"]) -- "YES / NO" --> RES
    RES --> W2
    W2 <--> JIRA["Jira"]
    W2 --> RES
    RES --> W3
    W3 --> CF["Confluence"]
```

## 4. Sequence

```mermaid
sequenceDiagram
    autonumber
    participant T as Trigger
    participant A as Agent (n8n)
    participant S as Google Sheets
    participant API as API under test
    participant SL as Slack
    actor QA as QA reviewer
    participant J as Jira
    participant C as Confluence

    T->>A: Start run
    A->>S: Read enabled test cases
    loop Each test case
        A->>API: HTTP request
        API-->>A: Status and body
        opt First attempt failed
            A->>API: Retry once after a delay
            API-->>A: Status and body
        end
        A->>S: Append PASS, FAIL, FLAKY or ERROR
        opt FAIL or ERROR
            A->>SL: Alert with link to the row
        end
    end
    A->>C: Publish run report
    QA->>S: Review evidence, type YES or NO
    A->>S: Poll for approved rows without a bug key
    alt YES
        A->>J: Search open bug for this test ID
        alt No open bug
            A->>J: Create bug
        else Bug exists
            A->>J: Add comment with new evidence
        end
        J-->>A: Bug key
        A->>S: Save bug key and link
        A->>SL: Reply with bug link
        A->>C: Update report
    else NO
        A->>S: Keep as rejected
    end
```

## 5. Bug lifecycle

```mermaid
stateDiagram-v2
    [*] --> Executed
    Executed --> Passed
    Executed --> Flaky: passed on retry
    Executed --> PendingReview: failed twice
    PendingReview --> Approved: YES
    PendingReview --> Rejected: NO
    Approved --> BugLinked: Jira key saved
    BugLinked --> [*]
    Rejected --> [*]
    Passed --> [*]
    Flaky --> [*]
```

## 6. Sheet design

**Tab `TestCases`**

| Column | Example |
|--------|---------|
| test_id | TC001 |
| name | Get user returns 200 |
| method | GET |
| url_path | /users/1 |
| headers_json | `{"Accept":"application/json"}` |
| body_json | (empty) |
| expected_status | 200 |
| expected_field | data.id |
| expected_value | 1 |
| priority | High |
| enabled | TRUE |

**Tab `Results`** (one row per test per run)

| Column | Filled by |
|--------|-----------|
| result_key (`run_id` + `test_id`), run_id, test_id, executed_at | Agent |
| result, actual_status, failure_reason, response_snippet | Agent |
| approval (`YES` / `NO`, drop-down) | Human |
| reviewer, review_note | Human |
| bug_key, bug_url | Agent |

Protect every column except the three human ones.

## 7. Workflows in n8n

### WF1: Run and evaluate
1. **Schedule Trigger** or **Webhook** (after deploy).
2. **Google Sheets: Get rows** from `TestCases`, filtered on `enabled = TRUE`.
3. **Loop Over Items**.
4. **HTTP Request**: URL = `{{$vars.BASE_URL}}{{$json.url_path}}`, set a timeout, turn on *Include Response Headers and Status* and *Never Error*. If `$vars` is not available on your plan, keep the base URL in a config node.
5. **Code**: evaluate (below).
6. **If** not PASS: **Wait**, call the API again, evaluate again. Pass on retry means `FLAKY`. Retry only requests that are safe to repeat.
7. **Google Sheets: Append row** to `Results`.
8. **If** `FAIL` or `ERROR`: **Slack: Send message**.

Code node (mode: *Run Once for Each Item*):

```javascript
const tc = $('Loop Over Items').item.json;
const res = $json;

const get = (obj, path) => path.split('.').reduce((o, k) => o?.[k], obj);
const reasons = [];

if (res.statusCode !== Number(tc.expected_status)) {
  reasons.push(`status ${res.statusCode}, expected ${tc.expected_status}`);
}
if (tc.expected_field) {
  const actual = get(res.body, tc.expected_field);
  if (String(actual) !== String(tc.expected_value)) {
    reasons.push(`${tc.expected_field} = ${actual}, expected ${tc.expected_value}`);
  }
}

return {
  json: {
    test_id: tc.test_id,
    result: reasons.length ? 'FAIL' : 'PASS',
    actual_status: res.statusCode,
    failure_reason: reasons.join('; '),
    response_snippet: JSON.stringify(res.body ?? '').slice(0, 500),
  },
};
```

For timeouts and connection failures, set the HTTP node's *On Error* to an error branch and record `ERROR`.

Slack message:

```text
:red_circle: {{result}} {{test_id}} - {{name}}
Reason: {{failure_reason}}
Run: {{run_id}}
Review and type YES or NO: <sheet row link>
```

### WF2: Approval to Jira
1. **Schedule Trigger** every 2 to 5 minutes.
2. **Get rows** from `Results`.
3. **Filter**: `approval` = `YES` (trimmed, upper case) and `bug_key` empty.
4. **Jira: search** with `project = QA AND labels = "tc-TC001" AND statusCategory != Done`.
5. **If** found, add a comment. Otherwise create a Bug labelled `api-test-agent` and `tc-<test_id>`.
6. **Update row** (match on `result_key`) with `bug_key` and `bug_url`.
7. Post the bug link to Slack.

Set WF2 to run one execution at a time where your setup allows it, so two runs cannot create the same bug.

Bug template:

```text
Summary: [API] <test name> - <failure_reason>
Environment: staging
Steps: <method> <url> with the test case data
Expected: status <expected_status>, <expected_field> = <expected_value>
Actual: status <actual_status>
Evidence: <response_snippet>
Traceability: <test_id>, <run_id>, approved by <reviewer>
```

### WF3: Report to Confluence
1. Triggered at the end of WF1 and after WF2 links a bug.
2. Aggregate the run: total, PASS, FAIL, FLAKY, ERROR, pass rate.
3. Build a table of failures with Jira links.
4. **HTTP Request** to Confluence: create one page per run (`POST /wiki/api/v2/pages`), then update that page (`PUT /wiki/api/v2/pages/{id}`, with the version number increased).

With Newman or Playwright, attach the HTML report from CI and link it on the page.

## 8. Best practices

- **Secrets:** keep tokens in n8n credentials or CI secrets, never in the sheet.
- **Safe target:** run against staging with test data. Mask tokens and personal data in saved responses.
- **No duplicates:** check `bug_key` first, then search Jira by test label.
- **Flaky tests:** retry once, mark `FLAKY`, and review the flaky list weekly.
- **Audit:** require `reviewer` before creating a bug, and use the sheet's version history.
- **Alert noise:** if many tests fail together, send one summary with details in the thread.
- **Watch the agent:** add an n8n error workflow that alerts Slack when a run itself breaks.
- **AI triage (optional):** an LLM may fill an `ai_suggestion` column (real bug, flaky, bad test case). It must never fill `approval`.

## 9. Rollout plan

| Phase | Scope | Done when |
|-------|-------|-----------|
| 1 | 5 to 10 tests, WF1, Slack | Results match manual checks |
| 2 | WF2 with a test Jira project | Re-running creates no duplicates |
| 3 | WF3 report | Every bug traces to a test and run |
| 4 | Deploy webhook, CI runner, AI triage | Team uses it on each release |

## 10. Why it works

- A QA team can build it.
- Every failure reaches the team in Slack.
- Bugs are traceable from test case to Jira ticket to report.
- Reports publish automatically.

**Agents do the repetitive work. People make the final call.**
