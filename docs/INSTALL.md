# Install and set up Conforge

This guide installs Conforge on a Jira Cloud site and prepares the data for the walkthrough in
[DEMO.md](DEMO.md). It takes about 20 minutes, most of it creating Jira data.

## What you need

- A Jira Cloud site where you are a site admin. Rovo must be enabled to use the Conforge Release
  Advisor agent. The dashboard works without Rovo.
- Two Jira projects. The walkthrough uses `PAY` for the release and `PLAT` for a platform team
  whose issue blocks it. Any keys work.
- Jira Administer Projects permission on the release project, so you can record decisions and
  outcomes. Viewers with only Browse Projects can read the dashboard but cannot write.
- A GitHub, GitLab, or Bitbucket repository connected to the Jira site, so a pull request can be
  linked to a Jira issue and indexed by Teamwork Graph.

## 1. Install the app

### From the installation link (judges)

Open the installation link supplied with the submission, choose your Jira site, and approve the
requested scopes:

| Scope                                                       | Why Conforge needs it                                                                   |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `read:jira-work`                                            | Read versions, release issues, labels, status categories, and issue links as you        |
| `read:jira-user`                                            | Show the names of people who recorded decisions and outcomes                            |
| `read:app-user-token`                                       | Let the Conforge API act as the signed-in user, so Jira applies that user's permissions |
| `read:graph:issue:jira`, `read:graph:pull-request:external` | Find pull requests linked to release issues with Teamwork Graph                         |
| `read:graph:deployment:external`                            | Find deployments linked to release issues with Teamwork Graph                           |
| `read:graph:user:atlassian`                                 | Show requested reviewers' names on pull request findings                                |

Conforge reads Jira and Teamwork Graph as the person viewing the page. It never changes Jira data
or a version's release state.

### From source (self-hosting)

The Forge app talks to a remote API (`apps/api`) backed by PostgreSQL.

1. Provision PostgreSQL 17 and a publicly reachable HTTPS host for the API.
2. Register the app once and note the environment ID:

   ```bash
   npm install
   npm install --global @forge/cli@latest
   forge login
   forge register Conforge
   forge environments list --json
   ```

3. Configure the API host with the values from `.env.example`: `DATABASE_URL`, `FORGE_APP_ID`
   (the ARI that `forge register` wrote to `manifest.yml`), and `FORGE_ENVIRONMENT_ID`. Then
   apply the migrations and start the API:

   ```bash
   npm run db:migrate --workspace @conforge/api
   npm run build && npm run start --workspace @conforge/api
   ```

   `GET https://<api-host>/ready` should return `200`.

4. Deploy and install the Forge app:

   ```bash
   export CONFORGE_API_BASE_URL=https://<api-host>
   npm run forge:lint
   npm run forge:deploy
   forge install --product jira --site <your-site>.atlassian.net
   ```

   After a deploy that adds scopes, run `forge install --upgrade` so an administrator can grant
   them.

5. For judges, open the app's **Distribution** page in the Atlassian developer console, set the
   app to sharing, and copy the installation link.

## 2. Create the demo data

Run the seed script with an API token for an account that can create issues in both projects
([create an API token](https://id.atlassian.com/manage-profile/security/api-tokens)):

```bash
JIRA_SITE=https://<your-site>.atlassian.net \
JIRA_EMAIL=<you@example.com> \
JIRA_API_TOKEN=<token> \
DEMO_PROJECT_KEY=PAY \
DEMO_PLATFORM_PROJECT_KEY=PLAT \
npm run demo:seed
```

Add `DEMO_PLATFORM_ASSIGNEE_ACCOUNT_ID=<account id>` to assign the platform blocker to a
specific person, or `DEMO_ISSUE_TYPE=<name>` if your projects have no `Task` type. Use
`npm run demo:seed -- --dry-run` to preview without credentials. You can run the script again
safely: it reuses versions and issues it already created, which carry the `conforge-demo` label.

The script creates:

| Item                                                                                     | Purpose                                                                           |
| ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Versions **Card Issuance 2.4**, **Card Issuance 2.5**, **Onboarding 1.0** in `PAY`       | The release under review, a later release in the same area, and an unrelated area |
| `PAY` issue "Issue virtual cards…" on 2.4 with `conforge-area-card-issuance`             | Release work; link the demo pull request to this issue                            |
| `PAY` issue "Staging verification…" on 2.4 with `conforge-required`                      | The required verification that blocks until it is Done                            |
| `PLAT` issue "Raise the provider API rate limit…" that **blocks** the 2.4 issue          | A cross-project incoming blocker                                                  |
| `PLAT` issue "Publish the card issuance metrics dashboard", **blocked by** the 2.4 issue | An outgoing link, which must not block the release                                |
| `PAY` issue on 2.5 with `conforge-area-card-issuance`                                    | Shares the area tag, so the 2.4 lesson appears here                               |
| `PAY` issue on Onboarding 1.0 with `conforge-area-onboarding`                            | An unrelated tag that must not show the 2.4 lesson                                |

### Link a pull request

Teamwork Graph only returns pull requests from a development tool connected to Jira. In a
connected repository, open a pull request whose **branch name or title contains the key of the
"Issue virtual cards…" issue**, for example `PAY-1-virtual-cards`. Leave it open for the first
part of the walkthrough. It may take a few minutes before it appears in the issue's Development
panel and in Teamwork Graph.

## 3. Open Conforge

Open the `PAY` project, then choose **Conforge** in the project sidebar. Select **Card Issuance
2.4**. You should see:

- **Blocked**, with the `PLAT` issue as an incoming blocker and the staging verification as an
  incomplete required check
- The open pull request as a review finding with a link to the repository
- All four sources listed under coverage

The outgoing `PLAT` dashboard link does not appear as a blocker.

## Use Conforge from an MCP client (optional)

Conforge exposes two read-only MCP tools: `get-release-assessment` and `get-release-history`.

- **In Rovo Studio:** create or edit an agent, open **Connected apps**, and add the Conforge
  tools.
- **From an external MCP client, such as an IDE assistant:** a site or org admin enables
  external MCP access for Conforge under Atlassian Administration → Apps → Sites → your site →
  Connected apps. Then add `https://mcp.atlassian.com/forge/<app UUID>` as a remote MCP server in
  the client. The UUID is the last part of `app.id` in `manifest.yml`. The client runs an OAuth
  consent flow where you pick the site and approve the tools.

Each tool takes `projectKey` and `versionId`, which can be a version ID or the exact release
name. Tools run with the invoking user's Jira permissions. Atlassian notes that a user may need
an existing consent entry for Conforge under **Connected apps** before third-party clients can
act as that user.

## Supported rules

| Rule                  | Set up in Jira                                                                                                                                                                                                                |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Required verification | Add the `conforge-required` label to an issue in the version. Any such issue outside the Done status category blocks the release. With none, the release needs review.                                                        |
| Incoming blocker      | Link another issue with the standard **Blocks** link type so that it _blocks_ a release issue. Other link types are not evaluated in the MVP.                                                                                 |
| Release area          | Add `conforge-area-<slug>` labels, for example `conforge-area-card-issuance`. Outcomes save the area labels from release issues without issue-level security, and later versions with the same exact label show the lesson.   |
| Linked pull requests  | Link PRs through a connected development tool. Open, draft, or unknown PRs need review.                                                                                                                                       |
| Linked deployments    | Connect a CI/CD tool, such as GitHub Actions, Bitbucket Pipelines, or Jenkins, that sends deployments to Jira. If the latest deployment to a non-development environment failed or was rolled back, the release needs review. |

Readiness uses Jira status categories, so custom workflow status names work.

## Reproduce on another release

1. Create a version in any project and add work items to it.
2. Add `conforge-required` to at least one verification issue, and a `conforge-area-<slug>`
   label to the release issues.
3. Optionally, link an issue from another project with **Blocks**, and link a pull request.
4. Open Conforge in that project and choose the version. Record a decision, mark the version as
   released in Jira, then record the outcome. A later version with the same area label shows the
   lesson.

## Verify on a test site

Some integration details cannot be confirmed from the documentation or unit tests. Check them
once on the test site, both as an administrator and as a user with only Browse Projects:

- [ ] The dashboard loads versions and assessments for the limited user. The limited user sees
      no decision or outcome form, and a direct `POST .../decisions` returns `403`.
- [ ] A blocker in a project the limited user cannot browse is reported only as incomplete
      coverage, without its key.
- [ ] Teamwork Graph returns the linked pull request and any linked deployments (`read:graph:*`
      scopes granted, repository and pipeline indexed). A missing Graph scope returns an empty
      result rather than an error, so "No linked … found" on a release that has links means a
      scope was not granted.
- [ ] Rovo: **Ask Conforge** opens the Conforge Release Advisor, and the agent's answer matches
      the dashboard's readiness, blocker, and evidence links. If the action fails, check the API
      logs for the incoming `/rovo/release-assessment` request. The request body shape, the
      invocation token's module key, and whether the user token header is present are not fully
      documented for endpoint-backed Rovo actions.
- [ ] MCP: in Rovo Studio, the Conforge tools are listed under Connected apps. From an external
      MCP client, `get-release-assessment` returns the same readiness as the dashboard, and
      `get-release-history` lists the recorded decisions.
- [ ] Deep links: selecting a release changes the page URL to `…/versions/<id>`, and reloading
      that URL opens the same release. Links in **What happened last time** use the
      `/jira/software/projects/…` path. For business projects, confirm that Jira redirects
      this path.

## Troubleshooting

| Symptom                               | Check                                                                                                                                                  |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| "Conforge is not connected"           | `CONFORGE_API_BASE_URL` points to the deployed API, `/ready` returns `200`, and `FORGE_APP_ID`/`FORGE_ENVIRONMENT_ID` match the installed environment. |
| "Jira user authorization is required" | Run `forge install --upgrade` and grant the scopes, then reload the page.                                                                              |
| Linked pull requests "unavailable"    | Graph scopes were granted, and the pull request is visible in the issue's Development panel.                                                           |
| Past outcomes "unavailable"           | The API cannot read PostgreSQL. Check `/ready`. Readiness is unaffected.                                                                               |
| No decision form                      | You need Administer Projects on the project. After an outcome, the timeline is complete.                                                               |
