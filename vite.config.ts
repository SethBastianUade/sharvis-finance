import { defineConfig } from "vite";
import preact from "@preact/preset-vite";

export default defineConfig({
  root: "src/web",
  plugins: [preact()],
  build: { outDir: "../../dist/client", emptyOutDir: true },
  // `npm run dev:web` gives hot reload; API calls go to `wrangler dev` on 8787.
  server: { proxy: { "/api": "http://localhost:8787" } },
});
