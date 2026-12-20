# Marketplace listing draft: Conforge

Draft content for an Atlassian Marketplace listing. Submitting it requires a vendor account and
must be done by the app owner in the Marketplace partner portal. Fill in the `TODO` values first.

## Before submitting

- [x] Deploy to the Forge **production** environment: `npm run forge:deploy:production`.
- [ ] Host the API on a production HTTPS domain with monitoring and backups. Set
      `CONFORGE_API_BASE_URL` for production. Because Conforge uses Forge Remote, the listing
      will not have the _Runs on Atlassian_ badge, and the privacy questionnaire must describe the
      remote host.
- [ ] Add regional remote URLs if you claim data residency (see the README's Forge Remote note).
- [ ] Prepare a 1280×800 app icon and at least three screenshots: the assessment, decision
      history, and Ask Conforge.
- [ ] Publish a privacy policy, terms of use, and a support channel. TODO: URLs.
- [ ] Submit the listing, then record the review ticket link in `docs/SUBMISSION.md`.

## Listing copy

**Name:** Conforge: Release Readiness

**Tagline (≤ 80 characters):** Know if a Jira release is ready to ship and remember what
happened last time.

**Summary:** Conforge reviews a Jira release using live evidence: unfinished work, required
verification, blockers from other projects, and pull requests and deployments from Teamwork
Graph. It gives a clear Blocked, Needs review, or Ready status with owners and next actions.
Leads record Ship or Hold decisions and the rollout outcome, and Conforge shows that lesson on the
next release in the same area. The Rovo agent and MCP tools explain the same evidence wherever
your team works.

**Highlights:**

1. _One review for every release signal._ Required checks, cross-project blockers, linked pull
   requests, and deployments, with honest coverage when a source can't be checked.
2. _Decisions with context._ Ship or Hold with a reason, the readiness at that moment, and an
   explicit acknowledgement when shipping with open findings.
3. _Lessons that come back._ Outcomes tagged by release area appear on future releases in the
   same area.

## Data and security answers

| Question                       | Answer                                                                                                                                                                                                                                                              |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Data read                      | Jira versions, release issues (status category, labels, assignee, issue links, security-level presence), project permissions, and Teamwork Graph pull requests and deployments linked to release issues. All of it is read as the signed-in user.                   |
| Data stored                    | Decision and outcome events: decision or outcome, reason, observation, lesson, `conforge-area-*` tags, the release (version) name, the assessment status at the time, the author's Atlassian account ID, and timestamps. Also the Forge installation and cloud IDs. |
| Data not stored                | Issue titles and descriptions, pull request or deployment content, Graph responses, access tokens.                                                                                                                                                                  |
| Where stored                   | PostgreSQL on the Conforge remote API host. TODO: hosting provider and region.                                                                                                                                                                                      |
| Who can read stored data       | Users with Browse Projects on the project. Writes require Administer Projects.                                                                                                                                                                                      |
| Data shared with third parties | None.                                                                                                                                                                                                                                                               |
| Logging                        | Structured logs redact Forge authentication and OAuth headers. Note bodies are not logged.                                                                                                                                                                          |
| Deletion                       | Uninstalling removes access. Installation data can be deleted on request. TODO: retention period and the deletion process.                                                                                                                                          |
| Scopes                         | `read:jira-work`, `read:jira-user`, `read:app-user-token`, `read:graph:issue:jira`, `read:graph:pull-request:external`, `read:graph:deployment:external`, `read:graph:user:atlassian`. All are read-only.                                                           |
