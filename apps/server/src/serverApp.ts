import type { Database } from "bun:sqlite";
import express from "express";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { createApplicationContext, type ServerAppOptions } from "./infrastructure/applicationContext";
import { applicationDirectory } from "./infrastructure/paths";
import { installAgentRoutes } from "./routes/agent";
import { installAssetsRoutes } from "./routes/assets";
import { installCanvasesRoutes } from "./routes/canvases";
import { installMediaToolsRoutes } from "./routes/mediaTools";
import { installModelsRoutes } from "./routes/models";
import { installProjectAssetsRoutes } from "./routes/projectAssets";
import { installProjectCreationRoutes } from "./routes/projectCreation";
import { installProjectsRoutes } from "./routes/projects";
import { installReviewsRoutes } from "./routes/reviews";
import { installSettingsRoutes } from "./routes/settings";
import { installStoryboardRoutes } from "./routes/storyboard";
import { installUiRoutes } from "./routes/ui";
import { installWorkspaceRoutes } from "./routes/workspace";
export { composeVideoPrompt } from "./modules/storyboard/videoPrompt";
export function createApp(database: Database, options: ServerAppOptions) {
    const app = express();
    const context = createApplicationContext(app, database, options);
    installUiRoutes(app, database, context);
    installAgentRoutes(app, context.agentProjects, context.tracked);
    installReviewsRoutes(app, database, context);
    installSettingsRoutes(app, database, context);
    installWorkspaceRoutes(app, database, context);
    installProjectCreationRoutes(app, database, context);
    installProjectsRoutes(app, database, context);
    installCanvasesRoutes(app, database, context);
    installAssetsRoutes(app, database, context);
    installProjectAssetsRoutes(app, database, context);
    installMediaToolsRoutes(app, context);
    installStoryboardRoutes(app, database, context);
    installModelsRoutes(app, database, context);
    const webDist = options.webDirectory ?? join(applicationDirectory, "build/web");
    if (existsSync(webDist)) {
        app.use(express.static(webDist));
        app.use((req, res, next) => {
            if (req.method !== "GET" || req.path.startsWith("/api/") || req.path.startsWith("/uploads/"))
                return next();
            return res.sendFile(join(webDist, "index.html"));
        });
    }
    app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
        const status = (error as {
            status?: number;
        })?.status
            ?? (error instanceof z.ZodError ? 400 : 500);
        res.status(status).json({
            code: status,
            data: null,
            errorCode: (error as {
                errorCode?: string;
            })?.errorCode,
            message: error instanceof z.ZodError
                ? error.issues.map((issue) => issue.message).join("；")
                : error instanceof Error
                    ? error.message
                    : "服务器错误",
        });
    });
    return app;
}
