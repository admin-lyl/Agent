import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
export default defineConfig({ plugins: [vue()], server: { port: 5174, strictPort: true, allowedHosts: ["123.56.23.79"], proxy: { "/api": "http://localhost:3100" } } });
