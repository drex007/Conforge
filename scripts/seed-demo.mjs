#!/usr/bin/env node
/**
 * Seeds the Conforge demo dataset (a fictional payments team) on a Jira Cloud test site.
 *
 * Creates, or reuses when they already exist:
 *   - Versions "Card Issuance 2.4", "Card Issuance 2.5", and "Onboarding 1.0" in the payments project
 *   - Release issues with `conforge-required` and `conforge-area-*` labels
 *   - A cross-project incoming blocker (platform issue blocks a 2.4 issue)
 *   - An outgoing link (a 2.4 issue blocks a platform issue) that must NOT block the release
 *
 * Every created issue carries the `conforge-demo` label so it can be found and removed later.
 * Linked pull requests cannot be created from Jira; see docs/INSTALL.md.
 *
 * Usage:
 *   JIRA_SITE=https://your-site.atlassian.net JIRA_EMAIL=you@example.com JIRA_API_TOKEN=... \
 *     node scripts/seed-demo.mjs [--dry-run]
 *
 * Optional: DEMO_PROJECT_KEY (default PAY), DEMO_PLATFORM_PROJECT_KEY (default PLAT),
 * DEMO_ISSUE_TYPE (default Task), DEMO_PLATFORM_ASSIGNEE_ACCOUNT_ID.
 */
import { pathToFileURL } from "node:url";

export const DEMO_LABEL = "conforge-demo";
export const CARD_AREA = "conforge-area-card-issuance";
export const ONBOARDING_AREA = "conforge-area-onboarding";

function isoDateFromToday(days, today = new Date()) {
  const date = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** The demo dataset, described independently of any Jira site. */
export function demoPlan(options = {}) {
  const today = options.today ?? new Date();

  return {
    issues: [
      {
        description:
          "Create virtual cards through the payment provider. Link the demo pull request to this issue.",
        fixVersion: "Card Issuance 2.4",
        labels: [DEMO_LABEL, CARD_AREA],
        project: "release",
        ref: "cardApi",
        summary: "Issue virtual cards through the payment provider",
      },
      {
        description:
          "Verify in staging that the provider returns the initial card balance after issuance.",
        fixVersion: "Card Issuance 2.4",
        labels: [DEMO_LABEL, CARD_AREA, "conforge-required"],
        project: "release",
        ref: "stagingVerification",
        summary: "Staging verification: card balance is returned after issuance",
      },
      {
        assignPlatformEngineer: true,
        description: "The provider rate limit must be raised before card issuance can ship.",
        labels: [DEMO_LABEL],
        project: "platform",
        ref: "platformBlocker",
        summary: "Raise the provider API rate limit for card issuance",
      },
      {
        description:
          "Depends on the card issuance release. This outgoing link must not block the release.",
        labels: [DEMO_LABEL],
        project: "platform",
        ref: "downstreamDashboard",
        summary: "Publish the card issuance metrics dashboard",
      },
      {
        description: "Show the available card balance in the cardholder app.",
        fixVersion: "Card Issuance 2.5",
        labels: [DEMO_LABEL, CARD_AREA],
        project: "release",
        ref: "cardBalanceUi",
        summary: "Show card balance in the cardholder app",
      },
      {
        description: "An unrelated release area used to show that unrelated lessons do not match.",
        fixVersion: "Onboarding 1.0",
        labels: [DEMO_LABEL, ONBOARDING_AREA, "conforge-required"],
        project: "release",
        ref: "onboardingChecklist",
        summary: "Onboarding checklist for new merchants",
      },
    ],
    links: [
      // From the release issue's point of view: cardApi "is blocked by" platformBlocker.
      { blocked: "cardApi", blocker: "platformBlocker" },
      // Outgoing: cardApi blocks downstreamDashboard, which must not block the release.
      { blocked: "downstreamDashboard", blocker: "cardApi" },
    ],
    versions: [
      {
        description: "Conforge demo: release with a cross-project blocker and required check.",
        name: "Card Issuance 2.4",
        releaseDate: isoDateFromToday(7, today),
      },
      {
        description: "Conforge demo: later release in the same area.",
        name: "Card Issuance 2.5",
        releaseDate: isoDateFromToday(28, today),
      },
      {
        description: "Conforge demo: unrelated release area.",
        name: "Onboarding 1.0",
        releaseDate: isoDateFromToday(14, today),
      },
    ],
  };
}

/** True when `issue` (as returned by Jira) shows `blockerKey` as an inward "is blocked by" link. */
export function hasIncomingBlocker(issue, blockerKey) {
  return (issue.fields?.issuelinks ?? []).some(
    (link) => link.type?.name?.toLowerCase() === "blocks" && link.inwardIssue?.key === blockerKey,
  );
}

function adf(text) {
  return {
    content: [{ content: [{ text, type: "text" }], type: "paragraph" }],
    type: "doc",
    version: 1,
  };
}

export function createJiraClient({ apiToken, email, site }) {
  const origin = new URL(site).origin;
  const authorization = `Basic ${Buffer.from(`${email}:${apiToken}`).toString("base64")}`;

  return async function jira(method, path, body) {
    const response = await fetch(new URL(path, origin), {
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: {
        accept: "application/json",
        authorization,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      method,
    });

    if (!response.ok) {
      const detail = await response.text();
      throw new Error(`${method} ${path} failed with ${response.status}: ${detail.slice(0, 500)}`);
    }

    // Some writes, such as POST /rest/api/3/issueLink, answer 201 with an empty body.
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  };
}

async function findDemoIssues(jira, projectKeys) {
  const found = new Map();
  let nextPageToken;

  do {
    const page = await jira("POST", "/rest/api/3/search/jql", {
      fields: ["summary"],
      jql: `project in (${projectKeys.join(", ")}) AND labels = ${DEMO_LABEL}`,
      maxResults: 100,
      ...(nextPageToken ? { nextPageToken } : {}),
    });

    for (const issue of page.issues) {
      found.set(issue.fields.summary, issue.key);
    }

    nextPageToken = page.isLast ? undefined : page.nextPageToken;
  } while (nextPageToken);

  return found;
}

async function ensureIncomingBlocker(jira, blockedKey, blockerKey, log) {
  const current = await jira("GET", `/rest/api/3/issue/${blockedKey}?fields=issuelinks`);

  if (hasIncomingBlocker(current, blockerKey)) {
    log(`  ✓ ${blockerKey} blocks ${blockedKey} (already linked)`);
    return;
  }

  await jira("POST", "/rest/api/3/issueLink", {
    inwardIssue: { key: blockerKey },
    outwardIssue: { key: blockedKey },
    type: { name: "Blocks" },
  });

  const linked = await jira("GET", `/rest/api/3/issue/${blockedKey}?fields=issuelinks`);

  if (hasIncomingBlocker(linked, blockerKey)) {
    log(`  + ${blockerKey} blocks ${blockedKey}`);
    return;
  }

  // Some sites interpret the link body the other way round: fix the direction and verify again.
  const wrong = (linked.fields?.issuelinks ?? []).find(
    (link) => link.type?.name?.toLowerCase() === "blocks" && link.outwardIssue?.key === blockerKey,
  );

  if (wrong) {
    await jira("DELETE", `/rest/api/3/issueLink/${wrong.id}`);
  }

  await jira("POST", "/rest/api/3/issueLink", {
    inwardIssue: { key: blockedKey },
    outwardIssue: { key: blockerKey },
    type: { name: "Blocks" },
  });

  const fixed = await jira("GET", `/rest/api/3/issue/${blockedKey}?fields=issuelinks`);

  if (!hasIncomingBlocker(fixed, blockerKey)) {
    throw new Error(`Could not create "${blockerKey} blocks ${blockedKey}" with the Blocks type`);
  }

  log(`  + ${blockerKey} blocks ${blockedKey}`);
}

export async function seedDemo(env = process.env, { dryRun = false, log = console.log } = {}) {
  const releaseProject = env.DEMO_PROJECT_KEY ?? "PAY";
  const platformProject = env.DEMO_PLATFORM_PROJECT_KEY ?? "PLAT";
  const issueType = env.DEMO_ISSUE_TYPE ?? "Task";
  const plan = demoPlan();
  const projectFor = (project) => (project === "release" ? releaseProject : platformProject);

  if (dryRun) {
    log(`Dry run for ${releaseProject} (release) and ${platformProject} (platform):`);
    for (const version of plan.versions) {
      log(`  version ${version.name} (${version.releaseDate})`);
    }
    for (const issue of plan.issues) {
      log(
        `  issue ${projectFor(issue.project)}: ${issue.summary} [${issue.labels.join(", ")}]${issue.fixVersion ? ` → ${issue.fixVersion}` : ""}`,
      );
    }
    for (const link of plan.links) {
      log(`  link ${link.blocker} blocks ${link.blocked}`);
    }
    return null;
  }

  for (const name of ["JIRA_SITE", "JIRA_EMAIL", "JIRA_API_TOKEN"]) {
    if (!env[name]) {
      throw new Error(`${name} is required (or pass --dry-run)`);
    }
  }

  const jira = createJiraClient({
    apiToken: env.JIRA_API_TOKEN,
    email: env.JIRA_EMAIL,
    site: env.JIRA_SITE,
  });
  const project = await jira("GET", `/rest/api/3/project/${releaseProject}`);
  await jira("GET", `/rest/api/3/project/${platformProject}`);

  log(`Versions in ${releaseProject}:`);
  const existingVersions = await jira("GET", `/rest/api/3/project/${releaseProject}/versions`);
  const versionIds = new Map();

  for (const version of plan.versions) {
    const existing = existingVersions.find((candidate) => candidate.name === version.name);

    if (existing) {
      versionIds.set(version.name, existing.id);
      log(`  ✓ ${version.name} (${existing.id})`);
      continue;
    }

    const created = await jira("POST", "/rest/api/3/version", {
      description: version.description,
      name: version.name,
      projectId: Number(project.id),
      releaseDate: version.releaseDate,
      released: false,
    });
    versionIds.set(version.name, created.id);
    log(`  + ${version.name} (${created.id})`);
  }

  log("Issues:");
  const existingIssues = await findDemoIssues(jira, [releaseProject, platformProject]);
  const keys = new Map();

  for (const issue of plan.issues) {
    const existingKey = existingIssues.get(issue.summary);

    if (existingKey) {
      keys.set(issue.ref, existingKey);
      log(`  ✓ ${existingKey} ${issue.summary}`);
      continue;
    }

    const created = await jira("POST", "/rest/api/3/issue", {
      fields: {
        description: adf(issue.description),
        issuetype: { name: issueType },
        labels: issue.labels,
        project: { key: projectFor(issue.project) },
        summary: issue.summary,
        ...(issue.fixVersion ? { fixVersions: [{ id: versionIds.get(issue.fixVersion) }] } : {}),
        ...(issue.assignPlatformEngineer && env.DEMO_PLATFORM_ASSIGNEE_ACCOUNT_ID
          ? { assignee: { accountId: env.DEMO_PLATFORM_ASSIGNEE_ACCOUNT_ID } }
          : {}),
      },
    });
    keys.set(issue.ref, created.key);
    log(`  + ${created.key} ${issue.summary}`);
  }

  log("Blocks links:");
  for (const link of plan.links) {
    await ensureIncomingBlocker(jira, keys.get(link.blocked), keys.get(link.blocker), log);
  }

  const summary = {
    cardApiIssue: keys.get("cardApi"),
    platformBlocker: keys.get("platformBlocker"),
    stagingVerification: keys.get("stagingVerification"),
    versions: Object.fromEntries(versionIds),
  };

  log("\nDemo data is ready:");
  log(`  Card Issuance 2.4 → version ${summary.versions["Card Issuance 2.4"]}`);
  log(`  Card Issuance 2.5 → version ${summary.versions["Card Issuance 2.5"]}`);
  log(`  Incoming blocker: ${summary.platformBlocker} blocks ${summary.cardApiIssue}`);
  log(`  Required verification: ${summary.stagingVerification}`);
  log(
    `\nNext: open a pull request whose branch or title contains ${summary.cardApiIssue}` +
      " in a repository connected to Jira, so Teamwork Graph links it to the issue.",
  );

  return summary;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  seedDemo(process.env, { dryRun: process.argv.includes("--dry-run") }).catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
