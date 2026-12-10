# Conforge demo walkthrough

A four-minute walkthrough for a fictional payments team shipping card issuance. Set up the site
and data first with [INSTALL.md](INSTALL.md). Issue keys below assume the seed script created
`PAY-1` (card API), `PAY-2` (staging verification), and `PLAT-1` (platform blocker). Use the keys
the script printed.

## Before recording

- The demo pull request for `PAY-1` is **open** and visible in the issue's Development panel.
- `PLAT-1` is assigned to a platform engineer and is not Done.
- `PAY-1` and `PAY-2` are not Done.
- You are signed in as a project administrator. Keep a second browser profile signed in as a
  Browse-only user if you want to show permissions.

## 1. Review the release (0:00–0:50)

1. Open `PAY` → **Conforge**. Select **Card Issuance 2.4**.
2. Point out the readiness label **Blocked**, the last-checked time, and the coverage list.
   Release work, incoming blockers, required verification, and linked pull requests come from
   live Jira and Teamwork Graph.
3. Walk through the findings in order:
   - `PLAT-1` blocks the release. It comes from another project, and its assignee is the
     suggested contact.
   - The required verification `PAY-2` is incomplete.
   - The linked pull request is open. The contact shown is its requested reviewer, or else the
     Jira assignee.
4. Note that the outgoing link to the metrics dashboard is not treated as a blocker.

## 2. Ask Rovo and hold (0:50–1:40)

1. Under **Ask Conforge**, choose **What do we need to do before shipping?**. The Conforge
   Release Advisor opens with the release pre-filled. It reports **Blocked**, the same blocker and
   evidence links as the dashboard, and the next actions.
2. Ask it to **Draft a hold decision from this evidence**. It returns a draft and says that the
   decision must be confirmed in the dashboard.
3. In **Decision history**, choose **Hold**, paste a short reason, choose **Review decision**,
   check the current assessment, and **Confirm and record**.

## 3. Resolve and ship (1:40–2:30)

1. In Jira, move `PLAT-1` and `PAY-2` to Done, then merge or close the pull request.
2. Back in Conforge, choose **Refresh evidence**. The blocker and verification findings clear
   and the release shows **Ready** (once `PAY-1` is also Done).
3. Record **Ship** with a reason. No acknowledgement is needed because the release is Ready. To
   show the safeguard instead, record Ship while a finding is still open: Conforge requires the
   acknowledgement checkbox and stores the assessment status at that moment.

## 4. Capture what happened (2:30–3:15)

1. In Jira, **Release** the Card Issuance 2.4 version (Releases → … → Release).
2. Refresh Conforge. **Record what happened after rollout** now appears. It previews
   `conforge-area-card-issuance` as a project-visible tag.
3. Choose **Issues observed**:
   - What happened: _The payment provider omitted the card balance in production even though the
     sandbox returned it._
   - Lesson: _After creating a card, verify the balance with a background provider call._
4. Record the outcome. The timeline is now complete.

## 5. Reuse the lesson (3:15–4:00)

1. Select **Card Issuance 2.5**. **What happened last time** shows the 2.4 outcome, the shared
   `conforge-area-card-issuance` tag, and a link back to the 2.4 review. Readiness is unchanged,
   because history is advisory.
2. Select **Onboarding 1.0**. It has an unrelated tag and shows no matching history.
3. In Jira, create a task on 2.5: _Verify card balance with a background provider call after
   creation_, labelled `conforge-required`. Refresh Conforge on 2.5: the open required check now
   makes the release **Blocked**.

## Optional: MCP (for the MCP bonus)

From an external MCP client connected to Conforge (see INSTALL.md), call
`get-release-assessment` with `projectKey: PAY` and `versionId: Card Issuance 2.5`. Then call
`get-release-history` for Card Issuance 2.4. The answers match the dashboard: the same readiness,
the same evidence links, and the recorded Hold, Ship, and outcome.

## Optional: permissions

As the Browse-only user, open the same release. The assessment and history are visible, and the
decision history explains that only project administrators can record decisions.
