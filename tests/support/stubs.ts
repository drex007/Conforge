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

/** Rovo actions for server tests that do not exercise the Rovo routes. */
export const unusedRovoActions = {
  assessment: async (): Promise<never> => {
    throw new Error("The Rovo assessment action was not expected in this test");
  },
  history: async (): Promise<never> => {
    throw new Error("The Rovo history action was not expected in this test");
  },
};
