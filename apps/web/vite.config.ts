import { resolve } from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const isStatic = process.env.VITE_STATIC_MODE === "true";

export default defineConfig({
  base: isStatic ? "./" : "/",
  plugins: [react()],
  optimizeDeps: {
    exclude: ["@sqlite.org/sqlite-wasm"],
  },
  worker: {
    format: "es",
  },
  resolve: {
    alias: {
      "@libreconta/contracts": resolve(__dirname, "../../packages/contracts/src/index.ts"),
      "@libreconta/shared": resolve(__dirname, "../../packages/shared/src/index.ts"),
      "@libreconta/db/browser": resolve(__dirname, "../../packages/db/src/browser.ts"),
      "@libreconta/db": resolve(__dirname, "../../packages/db/src/browser.ts"),
      "@libreconta/dbf-import/parser": resolve(__dirname, "../../packages/dbf-import/src/dbf-parser.ts"),
      "@libreconta/domain-master": resolve(__dirname, "../../packages/domain-master/src/index.ts"),
      "@libreconta/domain-accounting": resolve(__dirname, "../../packages/domain-accounting/src/index.ts"),
      "@libreconta/domain-inventory": resolve(__dirname, "../../packages/domain-inventory/src/index.ts"),
      "@libreconta/domain-payroll": resolve(__dirname, "../../packages/domain-payroll/src/index.ts"),
      "@libreconta/domain-fiscal": resolve(__dirname, "../../packages/domain-fiscal/src/index.ts"),
      "@libreconta/reporting": resolve(__dirname, "../../packages/reporting/src/index.ts"),
      "@libreconta/app-server/application": resolve(__dirname, "../../packages/app-server/src/application.ts"),
    },
  },
  build: {
    outDir: isStatic ? "dist-static" : "dist",
    target: "es2022",
  },
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:4310",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ""),
      },
    },
  },
});
