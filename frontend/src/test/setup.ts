// Vitest setup for Trisco's component tests.
// Loads the jest-dom matchers (toBeDisabled, toHaveValue, and the rest) and
// unmounts each render so the next case cannot see the previous form or sheet.
// Affects: frontend/vite.config.ts (setupFiles) and frontend/src/__tests__.

import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";

// jsdom keeps one document for the whole file. Unmounting is what makes
// getByRole("button", { name: "Anpassa" }) mean this test's button.
afterEach(() => {
  cleanup();
});
