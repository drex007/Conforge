import { createReleaseAssessmentService } from "./assessment/service.js";
import { createForgeFitVerifier } from "./auth/forge-fit.js";
import { parseEnvironment } from "./config/environment.js";
import { checkDatabaseConnection, createDatabasePool } from "./database/client.js";
import { createInstallationRegistrar } from "./database/installations.js";
import { createDatabase } from "./database/orm.js";
import { createJiraIncomingBlockerClient } from "./jira/blockers.js";
import { createJiraPermissionClient } from "./jira/permissions.js";
import {
  createJiraReleaseVersionClient,
  createJiraReleaseWorkClient,
} from "./jira/release-work.js";
import { createJiraSiteUrlResolver } from "./jira/site.js";
import { createJiraUserNameResolver } from "./jira/users.js";
import { createJiraVersionClient } from "./jira/versions.js";
import { createRovoAssessmentAction } from "./rovo/release-assessment-action.js";
import { createRovoHistoryAction } from "./rovo/release-history-action.js";
import { createReleaseTimelineService } from "./release-events/service.js";
import { createPostgresReleaseEventStore } from "./release-events/store.js";
import { buildServer } from "./server.js";
import { createTeamworkGraphDeploymentClient } from "./teamwork-graph/deployments.js";
import { createTeamworkGraphPullRequestClient } from "./teamwork-graph/pull-requests.js";
import { createJiraDevelopmentSummaryClient } from "./jira/development-summary.js";
import type { ReportTeamworkGraphIncomplete } from "./teamwork-graph/shared.js";

const environment = parseEnvironment();
const pool = createDatabasePool(environment.DATABASE_URL);
const database = createDatabase(pool);
const loadJiraReleaseWork = createJiraReleaseWorkClient();
const reportTeamworkGraphIncomplete: ReportTeamworkGraphIncomplete = (evidence) => {
  server.log.warn({ teamworkGraph: evidence }, "Teamwork Graph evidence incomplete");
};
const releaseEventStore = createPostgresReleaseEventStore(database);
const loadReleaseAssessment = createReleaseAssessmentService({
  loadDevelopmentSummaries: createJiraDevelopmentSummaryClient({
    onRawSummary: (issueId, raw) => {
      server.log.info({ developmentSummary: { issueId, raw } }, "Jira development summary");
    },
  }),
  loadJiraReleaseWork,
  loadLinkedDeployments: createTeamworkGraphDeploymentClient({
    onIncomplete: reportTeamworkGraphIncomplete,
  }),
  loadLinkedPullRequests: createTeamworkGraphPullRequestClient({
    onIncomplete: reportTeamworkGraphIncomplete,
  }),
  onHistoryError: (error) => {
    server.log.error({ err: error }, "Historical outcome lookup failed");
  },
  releaseEvents: releaseEventStore,
  resolveJiraIncomingBlockers: createJiraIncomingBlockerClient(),
});
const checkProjectPermissions = createJiraPermissionClient();
const listProjectVersions = createJiraVersionClient();
const releaseTimeline = createReleaseTimelineService({
  loadJiraReleaseVersion: createJiraReleaseVersionClient(),
  loadJiraReleaseWork,
  loadReleaseAssessment,
  resolveUserNames: createJiraUserNameResolver(),
  store: releaseEventStore,
});
const rovoDependencies = {
  checkProjectPermissions,
  listProjectVersions,
  resolveSiteUrl: createJiraSiteUrlResolver(),
};
const server = buildServer({
  checkProjectPermissions,
  forgeAuthentication: {
    registerInstallation: createInstallationRegistrar(database),
    verifyForgeInvocation: createForgeFitVerifier({
      appId: environment.FORGE_APP_ID,
      environmentId: environment.FORGE_ENVIRONMENT_ID,
    }),
  },
  listProjectVersions,
  loadReleaseAssessment,
  logLevel: environment.LOG_LEVEL,
  readinessProbe: async () => {
    await checkDatabaseConnection(pool);
  },
  releaseTimeline,
  rovoActions: {
    assessment: createRovoAssessmentAction({ ...rovoDependencies, loadReleaseAssessment }),
    history: createRovoHistoryAction({ ...rovoDependencies, releaseTimeline }),
  },
});

server.addHook("onClose", async () => {
  await pool.end();
});

let shutdownStarted = false;

async function shutdown(signal: NodeJS.Signals): Promise<void> {
  if (shutdownStarted) {
    return;
  }

  shutdownStarted = true;
  server.log.info({ signal }, "Graceful shutdown started");

  try {
    await server.close();
    server.log.info("Graceful shutdown complete");
  } catch (error) {
    server.log.error({ err: error }, "Graceful shutdown failed");
    process.exitCode = 1;
  }
}

process.once("SIGINT", () => {
  void shutdown("SIGINT");
});

process.once("SIGTERM", () => {
  void shutdown("SIGTERM");
});

try {
  const address = await server.listen({
    host: environment.API_HOST,
    port: environment.API_PORT,
  });
  server.log.info({ address }, "Conforge API listening");
} catch (error) {
  server.log.fatal({ err: error }, "Conforge API failed to start");
  await server.close();
  process.exitCode = 1;
}
