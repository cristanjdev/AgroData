import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: { "@": path.resolve(__dirname, "./src") },
  },
  test: {
    // Pure logic tests run in node; component tests opt into jsdom per-file via
    // a `// @vitest-environment jsdom` docblock at the top of the file.
    environment: "node",
    // Edge Function helpers that are pure TypeScript (no Deno APIs) are tested
    // here too; see supabase/functions/_shared/cropProduction.ts.
    include: ["src/**/*.test.{ts,tsx}", "supabase/functions/_shared/*.test.ts"],
    setupFiles: ["./src/test/setup.ts"],
  },
});
