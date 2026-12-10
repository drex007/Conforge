import type { ReleaseTimelineService } from "../../apps/api/src/release-events/service.js";

function unexpected(): never {
  throw new Error("The release timeline service was not expected in this test");
}

/** A timeline service for server tests that do not exercise release history routes. */
export const unusedReleaseTimeline: ReleaseTimelineService = {
  getTimeline: async () => unexpected(),
  previewOutcome: async () => unexpected(),
  recordDecision: async () => unexpected(),
  recordOutcome: async () => unexpected(),
};

/** A Rovo action for server tests that do not exercise the Rovo route. */
export const unusedRovoAssessmentAction = async (): Promise<never> => {
  throw new Error("The Rovo action was not expected in this test");
};
