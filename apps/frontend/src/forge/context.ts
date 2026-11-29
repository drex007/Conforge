export interface JiraProjectContext {
  id: string;
  key: string;
  type?: string;
}

export interface ConforgeForgeContext {
  accountId?: string;
  cloudId: string;
  project: JiraProjectContext;
  siteUrl: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`Forge context is missing ${field}`);
  }

  return value;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

export function parseForgeContext(value: unknown): ConforgeForgeContext {
  if (!isRecord(value) || !isRecord(value.extension)) {
    throw new Error("Forge context is missing extension data");
  }

  const project = value.extension.project;

  if (!isRecord(project)) {
    throw new Error("Forge context is missing the Jira project");
  }

  const accountId = optionalString(value.accountId);
  const projectType = optionalString(project.type);

  return {
    ...(accountId ? { accountId } : {}),
    cloudId: requiredString(value.cloudId, "cloudId"),
    project: {
      id: requiredString(project.id, "project.id"),
      key: requiredString(project.key, "project.key"),
      ...(projectType ? { type: projectType } : {}),
    },
    siteUrl: requiredString(value.siteUrl, "siteUrl"),
  };
}
