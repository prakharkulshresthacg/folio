import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: { port: 5180, strictPort: false },
  preview: { port: 5180 },
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 2500,
  },
  worker: { format: "es" },
});
