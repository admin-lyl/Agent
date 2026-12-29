import type {IncomingMessage, ServerResponse} from "node:http";
import type {Plugin} from "vite";

// The API sees Vite's socket address. Check the original peer before proxying
// machine-management requests, even if a remote client supplies a local Host.
export function localModelProxyAccess(req: IncomingMessage, res: ServerResponse, next: () => void) {
    const directoryPicker = /^\/api\/workspace\/directory-picker(?:[/?]|$)/i.test(req.url || "");
    if (!(directoryPicker || /^\/api\/local-models(?:[/?]|$)/i.test(req.url || ""))
        || ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress || "")) {
        next();
        return;
    }
    res.writeHead(403, {"Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store"});
    if (directoryPicker) {
        res.end(JSON.stringify({available: false, message: "系统目录选择器仅支持本机访问"}));
        return;
    }
    res.end(JSON.stringify({
        code: 403,
        errorCode: "LOCAL_MODEL_ACCESS_DENIED",
        message: "本地模型管理仅允许从本机应用访问"
    }));
}

export function localModelProxy(): Plugin {
    return {
        name: "local-model-proxy-access",
        configureServer(server) {
            server.middlewares.use(localModelProxyAccess);
        },
        configurePreviewServer(server) {
            server.middlewares.use(localModelProxyAccess);
        },
    };
}
