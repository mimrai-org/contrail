import { config } from "@repo/eslint-config/base";

/** @type {import("eslint").Linter.Config[]} */
export default [
  ...config,
  // Estado local del CLI de Trigger (builds temporales de dev), no es código.
  { ignores: [".trigger/**"] },
];
