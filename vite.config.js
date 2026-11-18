import { defineConfig } from "vite";
export default defineConfig({
  server: {
    host: "127.0.0.1",
    port: Number(process.env.DEV_PORT) || 5173,
    strictPort: true,
    proxy: {
      "/api": {
        target: process.env.API_TARGET || "http://127.0.0.1:8787",
        changeOrigin: false,
      },
    },
  },
  build: { target: "es2022" },
});
