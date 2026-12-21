import { describe, expect, it } from "vitest";

import { LINKED_DEPLOYMENTS_QUERY } from "../../apps/api/src/teamwork-graph/deployments.js";
import { LINKED_PULL_REQUESTS_QUERY } from "../../apps/api/src/teamwork-graph/pull-requests.js";

/**
 * Teamwork Graph rejects any query whose operation name is not `[company]_[operation]`, with a
 * company of at least 3 characters and an operation of at least 4, up to 100 characters in total.
 */
const OPERATION_NAME = /^[A-Za-z0-9]{3,}_[A-Za-z0-9]{4,}$/;

function operationName(query: string): string | undefined {
  return /^query\s+([A-Za-z0-9_]+)\s*\(/.exec(query)?.[1];
}

describe("Teamwork Graph operation names", () => {
  it.each([
    ["pull requests", LINKED_PULL_REQUESTS_QUERY],
    ["deployments", LINKED_DEPLOYMENTS_QUERY],
  ])("names the %s query in the company_operation shape Teamwork Graph requires", (_, query) => {
    const name = operationName(query);

    expect(name).toBeDefined();
    expect(name).toMatch(OPERATION_NAME);
    expect(name?.length).toBeLessThanOrEqual(100);
  });
});
