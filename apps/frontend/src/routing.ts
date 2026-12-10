import { view } from "@forge/bridge";

const VERSION_ROUTE = /^\/versions\/([^/]+)\/?$/;

/** Reads a version ID from a Conforge route such as `/versions/10001`. */
export function versionIdFromPath(pathname: string): string | null {
  const match = VERSION_ROUTE.exec(pathname);

  if (!match?.[1]) {
    return null;
  }

  try {
    const versionId = decodeURIComponent(match[1]);
    return versionId.trim().length > 0 && versionId.length <= 255 ? versionId : null;
  } catch {
    return null;
  }
}

export function versionPath(versionId: string): string {
  return `/versions/${encodeURIComponent(versionId)}`;
}

export interface ReleaseRouter {
  initialVersionId: string | null;
  showVersion(versionId: string): void;
}

/**
 * Connects the selected release to the Jira project page URL so a review can be bookmarked or
 * linked. Routing is optional: when the host cannot provide history, selection still works.
 */
export async function createReleaseRouter(): Promise<ReleaseRouter> {
  try {
    const history = await view.createHistory();

    return {
      initialVersionId: versionIdFromPath(history.location.pathname),
      showVersion(versionId) {
        const path = versionPath(versionId);

        if (history.location.pathname !== path) {
          history.push(path);
        }
      },
    };
  } catch {
    return { initialVersionId: null, showVersion: () => undefined };
  }
}
