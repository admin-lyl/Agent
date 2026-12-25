import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import { localModelProxy } from "./localModelProxy";

export default defineConfig({
  plugins: [vue(), localModelProxy()],
  server: {
    port: 5174,
    strictPort: true,
    allowedHosts: ["123.56.23.79"],
    // Preserve the browser's Host so the API can compare it with Origin.
    proxy: {
      "/api": { target: "http://localhost:3100", changeOrigin: false },
      "/uploads": { target: "http://localhost:3100", changeOrigin: false },
    },
  },
});
