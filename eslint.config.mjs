import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTypescript,
  { rules: { "@typescript-eslint/no-explicit-any": "off" } },
  { files: ["public/js/**/*.js"], rules: { "no-unused-expressions": "off", "@typescript-eslint/no-unused-expressions": "off" } },
  globalIgnores([".next/**", "node_modules/**", "public/legacy/**"]),
]);
