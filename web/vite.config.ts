import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Node supplies this when Vite loads the config; declared here so the config
// type-checks without pulling in @types/node for one variable.
declare const process: { env: Record<string, string | undefined> };

// The Go binary serves web/dist in production and knows nothing about Vite.
// In development the two run side by side, so /api is proxied to the binary
// rather than duplicating its routes or enabling CORS.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    proxy: {
      // Set KORLEARN_API when the binary runs on another port, e.g. 8099.
      "/api": process.env.KORLEARN_API ?? "http://localhost:8080",
    },
  },
});
