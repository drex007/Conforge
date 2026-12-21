# Conforge

Conforge is a Jira release-readiness and decision-history app. It combines Jira release
work, blockers, required verification, linked pull requests, and prior rollout outcomes
into a single review.

## Install

**[Install Conforge on your Jira site](https://developer.atlassian.com/console/install/498b09c6-722b-4b76-9cfb-ca519b050800?signature=AYABeEqX9umqaQ41TJOuA3JGFdEAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucB2Be6q5%2F9%2Bs29wBy%2BkQCR7AAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDFRdk%2F3LpVQLSXdt%2FwIBEIA78%2B31jIQCd8inlgtSBa8YnmlJYHxUbHV93oLiYPHQPfLjBunQ7i0yqoa3OjxXjeP6Ih6tWImzNwfp%2BrgAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgH6JmsCaGUTgG24SEN%2BoYEeAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMQsQ1%2FSWa1o%2FRWQnTAgEQgDt4GMqWkH2%2BB50r9crN4Ib21Iwx3fYyFBgycmAYBt8folCoxRP0u7ElqJvr%2B4xcryz7iiIk1h3nl7Q6PgAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAVGP0q0bvSYt7RWOBjmdnNwAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAyCg17RGnPD%2Bq2IXhwCARCAO3OzaSdAioLLi1WCfFBtPBlqi03Ad%2Be2lw87St1iRZ9Mit%2BGXwXjIvBQRKkyotG8AQRnEa4oJc0fX8bXAgAAAAAMAAAQAAAAAAAAAAAAAAAAAEKA%2BSNWIn6bi2eSB04ctiz%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADJCPaF3k7My%2BaM8UmbMgFakdcSBwjD7Lz8jkiuCUlQQ3sC%2FH4OktTroSJjo4eoApsnMeWE%2Fq%2B6ua2NXVJScKL5uOmI%3D&product=jira)** — choose your site and approve the
requested permissions. Then follow [docs/INSTALL.md](docs/INSTALL.md) to set up a space.

To install Conforge on a Jira site and set up a project for it, see
[docs/INSTALL.md](docs/INSTALL.md). Codegeist submission text
is in [docs/SUBMISSION.md](docs/SUBMISSION.md), and a Marketplace listing draft is in
[docs/MARKETPLACE.md](docs/MARKETPLACE.md).

## Repository layout

- `apps/frontend` — React Custom UI rendered in the Jira project page.
- `apps/api` — remote Node.js API for integrations, business logic, and persistence.
- `packages/contracts` — request and response contracts shared by the applications.
- `packages/readiness` — deterministic release-readiness rules.
- `docs` — installation guide, submission text, and Marketplace listing draft.
- `tests` — repository-level tests.

## Requirements

- Node.js 22 or newer
- npm 11 or newer
- PostgreSQL 17 or a compatible supported PostgreSQL version
- Forge CLI 16 or newer, using a Node.js patch version accepted by that CLI, when
  registering, validating, or deploying the Jira app

## Development commands

```bash
npm install
npm run check
```

Copy `.env.example` to `.env` and replace the example PostgreSQL credentials with your
local development and test database credentials. The API requires `DATABASE_URL`; it
does not create or administer the database server. After registering the Forge app, also
replace the all-zero `FORGE_APP_ID` with the complete app ARI written to `manifest.yml`.
Set `FORGE_ENVIRONMENT_ID` to the environment ARI so valid tokens created for another
environment of the same app are rejected. `forge environments list --json` lists the
registered environments after Forge setup.

You can verify the configured database connection from the API workspace:

```bash
set -a
source .env
set +a
npm run db:check --workspace @conforge/api
```

Database schema changes use generated, reviewable Drizzle migrations:

```bash
npm run db:generate --workspace @conforge/api -- --name=describe_change
npm run db:migrations:check --workspace @conforge/api
npm run db:migrate --workspace @conforge/api
```

Always review generated SQL in `migrations` before applying it. The initial
`app_installations` table establishes the tenant boundary using the trusted Forge
installation ID; application tables reference its internal UUID.

`release_events` is the append-only decision and outcome history. Each row stores the
installation, Jira project ID, version ID, a sequential `revision`, the client `request_id`
plus a fingerprint of the request body, the event type (`DECISION` or `OUTCOME`), a JSON
payload of project-visible notes, the author's account ID, and the server creation time.
Unique indexes on `(installation, project, version, revision)` and
`(installation, project, version, request_id)` plus a per-version advisory lock make appends
atomic: an identical retry returns the original event, a reused request ID with different input
is rejected, and a stale expected revision returns the current revision. A partial unique index
allows one outcome per version, and a descending index serves recent project outcomes for
historical matching.

The PostgreSQL store contract tests run against a real database only when `TEST_DATABASE_URL`
is set; the same contract is always exercised against the in-memory test store.

Start the remote API after exporting the variables from `.env`:

```bash
npm run dev --workspace @conforge/api
```

`GET /health` reports whether the API process is running. `GET /ready` additionally
checks PostgreSQL and returns `503` when the database is unavailable. Both probes are
public. Routes under `/api` validate the Forge Invocation Token and use its signed
installation ID as the tenant boundary. API logs are structured JSON and redact Forge
authentication and OAuth headers.

`GET /api/projects/:projectKey/versions` uses the current Forge user's Jira token and the
API base URL from the verified invocation token. It returns every project version through
the shared release contract, following Jira pagination and preserving archive and release
state for the version picker.

`GET /api/projects/:projectKey/versions/:versionId/assessment` uses the signed cloud, API, and
site context plus the current Forge user's Jira token. It validates that the version belongs to
the requested project, loads release work, then resolves incoming blockers and linked pull
requests concurrently. A failure in either independent evidence source produces unavailable
coverage while retaining results from the other sources; failure to load the foundational Jira
release remains a safe API error. The response uses the shared release-assessment contract.

Every `/api/projects/:projectKey/...` route checks the caller's current Jira project permissions
on the server with `GET /rest/api/3/mypermissions` before loading any evidence. Reading versions,
assessments, and stored release records requires Browse Projects; recording a decision or outcome
additionally requires Administer Projects. Direct resolver or endpoint invocations go through the
same checks as the dashboard.

Release history routes record human decisions separately from the computed assessment:

- `GET /api/projects/:projectKey/versions/:versionId/timeline` returns the ordered decision and
  outcome events, the current revision, and whether the caller may record a decision or outcome.
- `POST .../decisions` records `SHIP` or `HOLD` with a reason. The server re-reads the assessment
  before writing, stores the readiness status and check time it saw, and rejects the write with
  `ASSESSMENT_CHANGED` if the status differs from the one the lead reviewed. Shipping while the
  release is not `READY` requires `acknowledgedRisk` (`ACKNOWLEDGEMENT_REQUIRED` otherwise).
- `GET .../outcome-preview` lists the project-visible `conforge-area-*` tags that an outcome
  would store, so the author can see them before saving.
- `POST .../outcomes` records `SUCCEEDED`, `ISSUES_OBSERVED`, or `ROLLED_BACK` with an
  observation and lesson. Jira must report the version as released and the request must
  reference the latest decision, which must be `SHIP`. One outcome completes the timeline.

Writes carry a client `requestId` and `expectedRevision`. Conflicts return `409` with
`details.currentRevision`. The author comes from the signed invocation token and the timestamp
from server time. Conforge never changes Jira's release state.

The Jira adapter also provides an internal release-work snapshot for the assessment service.
It verifies the selected version belongs to the requested project, then uses Jira enhanced
JQL cursor pagination to load only status categories, labels, assignees, issue-security
presence, and direct issue-link references. Raw issue responses are not persisted.

The readiness package evaluates that normalized evidence with deterministic rules. It marks
incomplete `conforge-required` issues as blocking, other unfinished release work as needing
review, and releases with no visible work or no required verification as needing review. Rule
findings use stable IDs and safe Jira evidence links, with blocking findings taking precedence
over review findings and incomplete source coverage.

Incoming Jira dependencies are resolved separately under the caller's user token. Conforge
supports incoming links of the standard `Blocks` type, deduplicates shared targets, and bounds
parallel requests and the total scan. A verified target outside Jira's Done category blocks the
release. Targets that are inaccessible, malformed, timed out, or beyond the scan cap are counted
only as incomplete coverage so their issue identities are not disclosed.

Linked pull requests are loaded under the same caller identity with Teamwork Graph's curated
`jiraWorkItemLinkedExternalPullRequests` query. Conforge pages each release issue, deduplicates
shared pull requests, retains available requested-reviewer names, and treats open, draft, or
unknown states as review findings. Merged and declined pull requests are not actionable. GraphQL
partial errors, invalid pages, timeouts, and scan limits retain verified results while marking
pull-request coverage incomplete.

Linked deployments come from Teamwork Graph's curated `jiraWorkItemLinkedExternalDeployments`
query, run under the same caller identity and with the same paging, deduplication, scan limits,
and incomplete-coverage handling as pull requests. Conforge evaluates the latest deployment for
each pipeline and environment. When the latest deployment outside development failed or was
rolled back, it raises a review finding linked to the deployment. The coverage summary reports
the latest production state. Deployment history never blocks a release on its own.

The assessment evaluator combines all five coverage sources into one deterministic result, orders
findings globally by severity and stable ID, and gives blocking evidence precedence in the final
readiness status. A requested reviewer is the preferred pull-request contact; when none still needs
to act, the evaluator falls back to an assignee from a corresponding Jira release issue. A failed
independent blocker or pull-request source is reported as unavailable while already verified
evidence is retained.

Historical matching compares the `conforge-area-<slug>` labels on the release's visible issues
with the area tags saved by completed outcomes on other versions of the same project. The lookup
is bounded to the 50 most recent project outcomes and excludes the current version. Exact matches
are ranked by shared-tag count, then most recent outcome, and up to three are returned with their
shared tags, original decision, outcome, observation, lesson, and a link back to the original
Conforge review. Matches are advisory and never change readiness. The assessment also returns the
release's visible `areaTags` and a `historyStatus` so the dashboard can tell "no tags", "no
matches", and "history unavailable" apart.

Useful individual commands:

```bash
npm run build
npm run format
npm run lint
npm run test
npm run typecheck
```

## Forge Jira project page

The root `manifest.yml` registers `apps/frontend/dist` as a Custom UI Jira project page
and connects it to the remote API through Forge Remote. The frontend reads the current
project from Forge context, establishes an authenticated session through the configured
remote, and lists its visible non-archived Jira versions. The release picker defaults to
the closest dated unreleased version while keeping released versions available for history.
Selecting a release loads its live assessment and presents the readiness label, last-checked
time, all four source-coverage states, ordered findings, suggested contacts, next actions, and
safe evidence links. Assessment failures can be retried independently of the version list. A
failed manual refresh keeps the prior assessment visible but marks it as potentially outdated.

Below the assessment, **What happened last time** lists up to three prior outcomes that share an
exact area tag, with separate empty states for no area tags, no matches, and unavailable history.
A match opens the original review inside Conforge. **Decision history** lists the human Ship or
Hold decisions and the rollout outcome, labelled separately from the computed assessment. Project
administrators can review a decision against the current assessment before confirming it.
Shipping a release that is not Ready requires an explicit acknowledgement. After Jira marks the
version as released and the latest decision is Ship, administrators can record the outcome. The
form previews the project-visible area tags that will be saved. Save conflicts keep the form's
edits and reload the timeline, and retries reuse the same request ID.

The selected release is reflected in the project page URL as `/versions/<versionId>` through
`view.createHistory()`. Opening such a link selects that version if it is a visible,
non-archived version of the project. The server validates the project and version again on every
request.

## Rovo agent

`manifest.yml` registers the **Conforge Release Advisor** `rovo:agent` and one read-only
`action`, `get-release-assessment`. The action is backed by the `conforge-rovo-api` Forge
Remote endpoint (`POST /rovo/release-assessment`, user token enabled). It takes a project key and
a version ID or exact version name. It checks the caller's Browse Projects permission, verifies
that the version belongs to the project, and runs the same assessment service as the dashboard.
The response carries the same readiness, findings, evidence URLs, contacts (names and roles only),
coverage, and historical observations. It also includes a link to the dashboard review. When the
project or release is missing, the action returns the visible releases so the agent can ask which
one to review. Permission and source failures return `ok: false` with a safe message and an
instruction not to fill gaps from memory. Decisions and outcomes can only be written from the
dashboard.

A second read-only action, `get-release-history` (`POST /rovo/release-history` through the
`conforge-rovo-history-api` endpoint), returns a release's recorded decisions and outcome in
order, with author names but no account IDs. The agent uses it for "what did we decide?"
questions.

## MCP server

The `rovo:mcp` module `conforge-mcp` exposes both actions as MCP tools: `get-release-assessment`
and `get-release-history`. Rovo Studio agents can add them as tools. External MCP clients, such
as IDE assistants, can connect at `https://mcp.atlassian.com/forge/<app UUID>` once a site admin
enables external access for the installation. Every call runs under the invoking user's identity
and Jira permissions, and both tools are read-only. `app.rovo` declares the metadata Forge
requires for MCP apps from January 5, 2027: tag `conforge`, a description, and keywords.
`tests/manifest.test.ts` checks the documented limits and that every tool points to a read-only
action whose endpoint the API accepts and serves.

The dashboard's **Ask Conforge** card opens the agent with `rovo.open` and a prompt that names
the selected project and version. When Rovo is not enabled for the site or cannot be opened from
the page, the card shows a prompt to paste into standalone Rovo Chat.

The Rovo documentation does not specify the request body an endpoint-backed action receives, or
which module key its invocation token carries. The route reads inputs from the top level,
`payload`, or `inputs`. The token verifier accepts the UI endpoint, the Rovo endpoint, and the
action key. When the token omits the site URL, the API reads it from Jira `serverInfo`. Confirm
these on a test site; see `docs/INSTALL.md`.

Install and authenticate the Forge CLI, then register this source tree once:

```bash
npm install --global @forge/cli@latest
forge login
forge register Conforge
```

At the time of this setup, Forge CLI 16 requires Node.js `^22.23.4`, `^24.22.1`, or
`>=26.12.1`; its supported patch range is stricter than the application build itself.

`forge register` replaces the all-zero app ID in `manifest.yml` with the app ID owned by
your Atlassian developer account. Do not run it again for an already registered app.

Forge remotes require a publicly reachable HTTPS API. `manifest.yml` defaults
`CONFORGE_API_BASE_URL` to the production API, `https://conforge.floxera.xyz`. To point a
deployment at another API, set the variable to that origin (without a trailing path) before
linting and deploying:

```bash
export CONFORGE_API_BASE_URL=https://api.your-domain.example
npm run forge:lint
npm run forge:deploy
forge install --product jira --site your-site.atlassian.net
```

For the live app, run `npm run forge:deploy:production` and install with
`--environment production`. The `read:jira-work` and `read:app-user-token` scopes provision
the user-authorized token that the remote API consumes. Teamwork Graph pull-request discovery
also requires `read:graph:issue:jira` and `read:graph:pull-request:external`; deployment
discovery requires `read:graph:deployment:external`. Reviewer names use
`read:graph:user:atlassian`. After adding these scopes, upgrade an
existing Forge installation so an administrator can grant them.
The remote declares that PostgreSQL stores in-scope end-user data; regional remote URLs
and realm migration support will be required before claiming Forge data-residency pinning.
