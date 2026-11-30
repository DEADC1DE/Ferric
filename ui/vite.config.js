import { defineConfig } from "vite";

export default defineConfig(({ mode }) => ({
  clearScreen: false,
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
