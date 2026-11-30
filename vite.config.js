import { defineConfig } from "vite";
import { resolve } from "node:path";

export default defineConfig({
  // Relative asset paths so the built viewer works from any static host, a
  // CDN prefix, or a local file server without rewriting anything.
  base: "./",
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
