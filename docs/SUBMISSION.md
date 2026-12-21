# Codegeist 2026 submission: Conforge

Copy these sections into the Devpost form. Replace every `TODO` before submitting. Judges' testing steps are in the README.

| Field             | Value                                                                                                                                                                                                                   |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Project name      | Conforge                                                                                                                                                                                                                |
| Tagline           | Jira release readiness and decision history                                                                                                                                                                             |
| Category          | **Apps for Software Teams**                                                                                                                                                                                             |
| Bonus prizes      | Best app with Teamwork Graph integration, Best app with Atlassian MCP, Best Agents (Rovo). Check the official rules for how many bonus prizes one submission can win, and list the bonuses in that order of preference. |
| Installation link | See the Install section of the README (the full link is longer than some form fields allow)                                                                                                                             |
| Demo video        | TODO: public YouTube URL, under 5 minutes                                                                                                                                                                               |
| Testing steps     | README, "Test Conforge step by step": https://github.com/drex007/Conforge#test-conforge-step-by-step                                                                                                                    |
| Repository        | https://github.com/drex007/Conforge                                                                                                                                                                                     |

## Inspiration

A team can close every ticket in its own project and still ship something that isn't ready. A
dependency in another project is still open. A staging check only lives in someone's head. A pull
request was never merged. Even when a release goes well, the lesson from the last rollout in the
same area is gone by the next release. Jira Releases shows progress. It doesn't say whether to
ship, who can unblock the release, or what happened last time.

## What it does

Conforge adds a release review tab to Jira projects. For a selected version it:

1. **Assesses readiness from live evidence.** It reads release work and required verification
   (`conforge-required`), incoming **Blocks** links from any project, pull requests linked
   through Teamwork Graph, and deployments linked through Teamwork Graph. Deterministic rules give
   **Blocked**, **Needs review**, or **Ready**. Each finding has a plain reason, a suggested
   contact, an evidence link, and a next action. Coverage is reported separately, so a source
   that failed or was cut short shows as incomplete instead of looking like a pass.
2. **Explains it through Rovo.** The _Conforge Release Advisor_ agent calls the same assessment,
   cites the same evidence, and drafts Ship or Hold decisions for a human to confirm.
3. **Records the human decision.** Project admins record Ship or Hold with a reason. Shipping a
   release that isn't Ready requires explicit acknowledgement, and Conforge stores the assessment
   status at that moment.
4. **Closes the loop.** After Jira marks the version released, the team records what happened and
   one lesson. The lesson is tagged with the release's `conforge-area-*` labels.
5. **Brings the lesson back.** Later releases that share an exact area tag show the prior outcome
   next to their own assessment.

The same two read-only tools (current assessment and decision history) are exposed as an MCP
server, so IDE assistants and other agents can ask about release readiness with the user's own
Jira permissions.

## How we built it

- **Forge:** a `jira:projectPage` Custom UI (React) connected through Forge Remote to a Node.js
  (Fastify) API. Every request is authenticated with the Forge Invocation Token and runs Jira and
  Graph calls with the user's own token (`appUserToken`), so people only see evidence they are
  allowed to see.
- **Jira:** project versions, enhanced JQL search with cursor pagination, issue links
  (direction-checked Blocks), and `mypermissions` checks on every route. Browse Projects is
  needed to read and Administer Projects to write.
- **Teamwork Graph:** the curated `jiraWorkItemLinkedExternalPullRequests` and
  `jiraWorkItemLinkedExternalDeployments` queries, using issue ARIs. They run with bounded
  concurrency and paging. Partial GraphQL errors and scan limits become _incomplete coverage_,
  never a false Ready. When the Graph returns null entries for a work item, Conforge falls back to
  Jira's Development summary for it and says so in the coverage panel.
- **Rovo:** a `rovo:agent` with two read-only `action` modules backed by Forge Remote endpoints.
  The dashboard opens the agent through the Rovo bridge with the release pre-filled.
- **MCP:** a `rovo:mcp` module exposes the same actions as MCP tools, with the `app.rovo`
  metadata Forge requires.
- **Storage:** an append-only PostgreSQL event log with sequential revisions, idempotent request
  IDs, and optimistic concurrency. It stores only project-visible notes and area tags. Raw issue,
  pull request, and Graph data is never stored.
- About 270 automated tests cover the rules, adapters, permissions, concurrency, the UI, and
  manifest consistency.

## How it meets the technology requirement

Conforge is a Forge app built on Jira (project page, REST APIs), Teamwork Graph (two curated
queries consumed under the user's identity), and Rovo (an agent, actions, and an MCP server).

### Bonus prize details

- **Rovo agents:** `rovo:agent` _Conforge Release Advisor_ plus reusable read-only `action`
  modules (`get-release-assessment`, `get-release-history`) that other agents can call.
- **Atlassian MCP:** the `rovo:mcp` module `conforge-mcp` exposes both actions as MCP tools for
  Rovo Studio and external MCP clients (`https://mcp.atlassian.com/forge/<app UUID>`).
- **Teamwork Graph:** consumes `jiraWorkItemLinkedExternalPullRequests` (with reviewers and
  states) and `jiraWorkItemLinkedExternalDeployments` (with environment, pipeline, and state).
  The Graph evidence drives readiness findings, suggested contacts, and coverage.

## Challenges

- Separating _no data_ from _couldn't check_. A Graph query that succeeds with no links is
  reported differently from one that errors or is cut short, and only the first can lead to
  Ready.
- Not leaking restricted work. A blocker the viewer can't see only counts toward incomplete
  coverage. Area tags are saved only from issues without issue-level security.
- Keeping the AI out of the write path. Rovo explains and drafts, and a project admin confirms
  in the dashboard against a fresh assessment.

## What's next

Configurable rules and link types, Confluence release notes generated from the decision timeline,
and a Marketplace listing.
