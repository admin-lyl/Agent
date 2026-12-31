import {createHash} from "node:crypto";
import {createConnection, createServer} from "node:net";
import {resolve} from "node:path";
import {tmpdir} from "node:os";

/** A kernel-owned endpoint avoids stale PID/lock files after crashes. */
export async function claimInstance(directory: string, activate: () => void) {
    const key = createHash("sha256").update(resolve(directory).toLowerCase()).digest("hex").slice(0, 24);
    const endpoint = process.platform === "win32" ? `\\\\.\\pipe\\h3-video-${key}` : resolve(tmpdir(), `h3-video-${key}.sock`);
    const server = createServer((socket) => {
        socket.setTimeout(2000, () => socket.destroy());
        socket.once("data", () => {
            activate();
            socket.end("ok");
        });
        socket.on("error", () => socket.destroy());
    });
    try {
        await new Promise<void>((resolve, reject) => {
            server.once("error", reject);
            server.listen(endpoint, () => {
                server.off("error", reject);
                resolve();
            });
        });
        return server;
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
        await new Promise<void>((resolve, reject) => {
            const socket = createConnection(endpoint);
            socket.setTimeout(2000, () => socket.destroy(new Error("已有桌面实例没有响应，请关闭后重试")));
            socket.on("connect", () => socket.write("activate"));
            socket.on("data", () => {
                socket.end();
                resolve();
            });
            socket.on("error", reject);
        });
        return null;
    }
}
