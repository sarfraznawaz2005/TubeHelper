import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

// Dev mode only: React live reload needs one inline script and a websocket.
// The production build keeps the strict Content Security Policy from index.html.
const devCsp: Plugin = {
  name: "tubehelper-dev-csp",
  apply: "serve",
  transformIndexHtml(html) {
    return html
      .replace("script-src 'self'", "script-src 'self' 'unsafe-inline'")
      .replace("connect-src 'self'", "connect-src 'self' ws://127.0.0.1:* http://127.0.0.1:*");
  },
};

export default defineConfig({
  root: "src/renderer",
  base: "./",
  plugins: [react(), devCsp],
  server: { host: "127.0.0.1", port: 5173, strictPort: false },
  build: { outDir: "../../dist/renderer", emptyOutDir: true },
});
