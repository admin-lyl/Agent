import type {RequestHandler} from "express";

/** Tracks handler completion, even when the client has already disconnected. */
export function createActivity() {
    let pending = 0;
    let closing = false;

    function begin() {
        pending++;
        let released = false;
        return () => {
            if (!released) {
                released = true;
                pending--;
            }
        };
    }

    const middleware: RequestHandler = (req, res, next) => {
        if (closing) return void res.status(503).json({code: 503, message: "应用正在退出，请稍后重试"});
        if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
            // Includes requests still receiving/parsing a canvas or asset upload.
            const release = begin();
            res.once("finish", release);
            res.once("close", release);
        }
        next();
    };
    const track = <P extends Record<string, string>>(handler: RequestHandler<P>): RequestHandler<P> => async (req, res, next) => {
        const release = begin();
        try {
            return await handler(req, res, next);
        } finally {
            release();
        }
    };
    return {
        middleware, track,
        isActive: () => pending > 0,
        beginShutdown(hasBackgroundWork: () => boolean) {
            if (closing) return true;
            if (pending || hasBackgroundWork()) return false;
            // No await between checking activity and refusing new work.
            closing = true;
            return true;
        },
        resume: () => {
            closing = false;
        },
    };
}
