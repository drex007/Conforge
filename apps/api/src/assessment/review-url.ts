const APP_ARI = /^ari:cloud:ecosystem::app\/([0-9a-f-]{36})$/i;
const ENVIRONMENT_ARI = /^ari:cloud:ecosystem::environment\/[0-9a-f-]{36}\/([0-9a-f-]{36})$/i;

export interface ConforgeReviewUrlInput {
  appId: string;
  environmentId: string;
  projectKey: string;
  siteUrl: string;
}

/**
 * Builds the deep link to the Conforge project page for one version. Forge project pages live at
 * `/jira/{projectType}/projects/{projectKey}/apps/{appId}/{envId}` and Conforge routes versions
 * with `view.createHistory()` under `/versions/{versionId}`.
 */
export function createReviewUrlBuilder(
  input: ConforgeReviewUrlInput,
): (versionId: string) => string {
  const appId = APP_ARI.exec(input.appId)?.[1];
  const environmentId = ENVIRONMENT_ARI.exec(input.environmentId)?.[1];
  const site = new URL(input.siteUrl);

  if (site.protocol !== "https:") {
    throw new TypeError("Conforge review links must use HTTPS");
  }

  return (versionId) => {
    const path =
      appId && environmentId
        ? `/jira/software/projects/${encodeURIComponent(input.projectKey)}/apps/${appId}/${environmentId}/versions/${encodeURIComponent(versionId)}`
        : `/jira/software/projects/${encodeURIComponent(input.projectKey)}`;

    return new URL(path, site).toString();
  };
}
