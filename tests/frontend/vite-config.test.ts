import { describe, expect, it } from "vitest";

import config from "../../apps/frontend/vite.config.js";

describe("frontend build config", () => {
  it("emits relative asset URLs so Forge can serve the page from a sub-path", () => {
    expect(config.base).toBe("./");
  });
});
