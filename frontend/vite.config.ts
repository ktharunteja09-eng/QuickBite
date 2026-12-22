/// <reference types="vitest" />
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const appName = (env.VITE_APP_NAME || process.env.VITE_APP_NAME || "QuickBite").trim();

  return {
    plugins: [
      react(),
      {
        name: "inject-app-title",
        transformIndexHtml(html) {
          return html.replace(/__APP_NAME__/g, appName);
        },
      },
    ],
    build: {
      rollupOptions: {
        output: {
          manualChunks: {
            leaflet: ["leaflet", "react-leaflet"],
            radix: [
              "@radix-ui/react-dialog",
              "@radix-ui/react-dropdown-menu",
              "@radix-ui/react-tabs",
            ],
            realtime: ["socket.io-client"],
          },
        },
      },
    },
    server: {
      port: 5173,
      proxy: {
        "/api": {
          target: "http://127.0.0.1:80",
          changeOrigin: true,
        },
        "/socket.io": {
          target: "http://127.0.0.1:80",
          ws: true,
          changeOrigin: true,
        },
      },
    },
    test: {
      globals: true,
      environment: "jsdom",
      setupFiles: "./src/test/setup.ts",
    },
  };
});
