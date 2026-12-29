import {randomBytes} from "node:crypto";

interface DesktopRequest {
    method: string;
    path: string;
    query: Record<string, unknown>;
    socket: { remoteAddress?: string };

    get(name: string): string | undefined
}

interface DesktopResponse {
    setHeader(name: string, value: string): void;

    redirect(path: string): void;

    sendStatus(status: number): void
}

type DesktopHandler = (req: DesktopRequest, res: DesktopResponse, next: () => void) => void;

interface DesktopApp {
    use(handler: DesktopHandler): unknown
}

export function installDesktopGuard(app: DesktopApp, getOrigin: () => string) {
    const token = randomBytes(32).toString("hex");
    app.use((req, res, next) => {
        const origin = getOrigin();
        const source = req.get("origin");
        if (req.path === "/desktop-session" && req.method === "GET") {
            if (`http://${req.get("host")}` !== origin || source && source !== origin
                || !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress || "")) {
                res.sendStatus(403);
                return;
            }
            if (req.query.token !== token) {
                res.sendStatus(403);
                return;
            }
            res.setHeader("Cache-Control", "no-store");
            res.setHeader("Set-Cookie", `h3-desktop=${token}; HttpOnly; SameSite=Strict; Path=/`);
            res.redirect("/app/home?desktop=1");
            return;
        }
        if (`http://${req.get("host")}` !== origin || source && source !== origin
            || !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress || "")) {
            res.sendStatus(403);
            return;
        }
        const authenticated = (req.get("cookie") || "").split(";").some(part => part.trim() === `h3-desktop=${token}`);
        if (!authenticated) {
            res.sendStatus(403);
            return;
        }
        next();
    });
    return token;
}
