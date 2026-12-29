import {defineConfig, loadEnv} from "vite";
import {fileURLToPath} from "node:url";
import vue from "@vitejs/plugin-vue";
import {localModelProxy} from "./localModelProxy";

export default defineConfig(({mode}) => {
    const env = {...loadEnv(mode, fileURLToPath(new URL("../../", import.meta.url)), ""), ...process.env};
    const port = Number(env.H3_WEB_PORT || 5174);
    const apiPort = Number(env.PORT || 3100);
    for (const value of [port, apiPort]) if (!Number.isInteger(value) || value < 1 || value > 65535) throw new Error("端口必须是 1–65535 的整数");
    const target = `http://127.0.0.1:${apiPort}`;
    return {
        plugins: [vue(), localModelProxy()],
        server: {
            port,
            strictPort: true,
            allowedHosts: ["123.56.23.79"],
            // Preserve the browser's Host so the API can compare it with Origin.
            proxy: {
                "/api": {target, changeOrigin: false},
                "/uploads": {target, changeOrigin: false},
            },
        },
        build: {outDir: "../../build/web", emptyOutDir: true},
    };
});
