import { defineConfig } from "vite";
import { cpSync, existsSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Twin packages are authored outside the bundler (they come from the Python
 * pipeline), so they are copied into the build verbatim. Without this the dev
 * server works and the deployed site 404s on every manifest.
 */
function copyPackages() {
  return {
    name: "luna-copy-packages",
    closeBundle() {
      const from = resolve(process.cwd(), "packages");
      const to = resolve(process.cwd(), "dist", "packages");
      if (existsSync(from)) cpSync(from, to, { recursive: true });
    },
  };
}

export default defineConfig({
  // Relative asset paths so the built viewer works from any static host, a
  // CDN prefix, or a local file server without rewriting anything.
  base: "./",
  plugins: [copyPackages()],
  build: {
    outDir: "dist",
    assetsDir: "assets",
    sourcemap: false,
    rollupOptions: {
      input: {
        twin: resolve(process.cwd(), "index.html"),
        capture: resolve(process.cwd(), "capture.html"),
      },
    },
  },
  server: {
    host: "0.0.0.0",
    port: 5173,
  },
});
