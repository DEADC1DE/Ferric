import { readFileSync } from "node:fs";
import { defineConfig } from "vite";

const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));

export default defineConfig(({ mode }) => ({
  clearScreen: false,
  define: { __APP_VERSION__: JSON.stringify(version) },
  server: {
    port: 5173,
    strictPort: true,
    allowedHosts: true,
  },
  envPrefix: ["VITE_"],
  build: {
    target: "esnext",
    minify: mode === "development" ? false : "esbuild",
    sourcemap: mode === "development",
  },
}));
