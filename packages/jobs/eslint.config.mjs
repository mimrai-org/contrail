import { config } from "@repo/eslint-config/base";

/** @type {import("eslint").Linter.Config[]} */
export default [
  ...config,
  // Local state of the Trigger CLI (temporary dev builds), not code.
  { ignores: [".trigger/**"] },
];
