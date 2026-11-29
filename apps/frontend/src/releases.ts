export interface ReleaseVersion {
  archived: boolean;
  id: string;
  name: string;
  projectId: string;
  projectKey: string;
  releaseDate: string | null;
  released: boolean;
}

interface ProjectVersionsResponse {
  versions: ReleaseVersion[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > 255) {
    throw new Error(`The Conforge API returned an invalid ${field}`);
  }

  return value.trim();
}

function releaseDate(value: unknown): string | null {
  if (value === null) {
    return null;
  }

  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    Number.isNaN(Date.parse(`${value}T00:00:00Z`)) ||
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value
  ) {
    throw new Error("The Conforge API returned an invalid release date");
  }

  return value;
}

function parseVersion(value: unknown): ReleaseVersion {
  if (
    !isRecord(value) ||
    typeof value.archived !== "boolean" ||
    typeof value.released !== "boolean"
  ) {
    throw new Error("The Conforge API returned an invalid release version");
  }

  return {
    archived: value.archived,
    id: requiredString(value.id, "version ID"),
    name: requiredString(value.name, "version name"),
    projectId: requiredString(value.projectId, "project ID"),
    projectKey: requiredString(value.projectKey, "project key"),
    releaseDate: releaseDate(value.releaseDate),
    released: value.released,
  };
}

export function parseProjectVersionsResponse(value: unknown): ProjectVersionsResponse {
  if (!isRecord(value) || !Array.isArray(value.versions)) {
    throw new Error("The Conforge API returned an invalid project versions response");
  }

  const versions = value.versions.map(parseVersion);

  if (new Set(versions.map((version) => version.id)).size !== versions.length) {
    throw new Error("The Conforge API returned duplicate release versions");
  }

  return { versions };
}

export function selectableVersions(versions: ReleaseVersion[]): ReleaseVersion[] {
  return versions.filter((version) => !version.archived);
}

function distanceFrom(date: string, now: Date): number {
  return Math.abs(Date.parse(`${date}T00:00:00Z`) - now.getTime());
}

export function selectDefaultVersion(
  versions: ReleaseVersion[],
  now: Date = new Date(),
): ReleaseVersion | null {
  const available = selectableVersions(versions);
  const datedUnreleased = available
    .filter(
      (version): version is ReleaseVersion & { releaseDate: string } =>
        !version.released && version.releaseDate !== null,
    )
    .sort((left, right) => {
      const distance = distanceFrom(left.releaseDate, now) - distanceFrom(right.releaseDate, now);
      return distance || left.releaseDate.localeCompare(right.releaseDate);
    });

  return (
    datedUnreleased[0] ?? available.find((version) => !version.released) ?? available[0] ?? null
  );
}
