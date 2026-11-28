// eslint.config.mjs — Obsidian's recommended rules (the same set the community plugin review uses).
import { defineConfig, globalIgnores } from "eslint/config";
import obsidianmd from "eslint-plugin-obsidianmd";

export default defineConfig([
  // Build output, Node build scripts, third-party reference code and the test vault are not plugin code.
  globalIgnores(["node_modules", "dist", "main.js", "esbuild.config.mjs", "reference", "test-vault", "docs"]),
  ...obsidianmd.configs.recommended,
  {
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: ["eslint.config.*"],
        },
      },
    },
  },
]);
