import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { Express } from "express";
import { createDatabase } from "./infrastructure/database";
import { createApp } from "./serverApp";
import type { LocalModelDependencies } from "./modules/localModels/manager";
import { createProjectOwnership } from "./infrastructure/projectOwnership";

export interface ServerOptions {
  dataDirectory: string;
  webDirectory?: string;
  port?: number;
  host?: string;
  configure?: (app: Express) => void;
  localModels?: Partial<LocalModelDependencies>;
}

export interface ServerRuntime {
  app: ReturnType<typeof createApp>;
  database: ReturnType<typeof createDatabase>;
  server: ReturnType<typeof createServer>;
  port: number;
  url: string;
  close(): Promise<void>;
}

/** Used by both the web CLI and desktop host; importing this module starts nothing. */
export async function startServer(options: ServerOptions): Promise<ServerRuntime> {
  const ownership = createProjectOwnership(options.dataDirectory);
  let database: ReturnType<typeof createDatabase>;
  try { database = createDatabase(options.dataDirectory, ownership); }
  catch (error) { ownership.close(); throw error; }
  const server = createServer();
  let app: ReturnType<typeof createApp> | undefined;
  let closed = false;
  try {
    app = createApp(database, { ...options, ownership, deferBackgroundStart: true });
    const currentApp = app;
    server.on("request", app);
    const host = options.host ?? "127.0.0.1";
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(options.port ?? 0, host, () => {
        server.off("error", reject);
        resolve();
      });
    });
    const port = (server.address() as AddressInfo).port;
    currentApp.locals.startBackground();
    let closing: Promise<void> | undefined;
    return {
      app, database, server, port,
      url: `http://${host === "0.0.0.0" ? "localhost" : host}:${port}`,
      close() {
        if (closing) return closing;
        if (closed) return Promise.resolve();
        if (!currentApp.locals.beginShutdown()) {
          return Promise.reject(new Error("仍有生成、保存或状态核对任务，请等待完成，或先暂停制作、停止跟踪节点任务后再退出"));
        }
        closed = true;
        closing = (async () => {
          try {
            await currentApp.locals.prepareShutdown();
            await new Promise<void>((resolve, reject) => {
              server.close((error) => {
                database.close();
                ownership.close();
                if (error) reject(error); else resolve();
              });
              server.closeAllConnections();
            });
          } catch (error) {
            closed = false;
            closing = undefined;
            currentApp.locals.resumeAfterShutdown();
            throw error;
          }
        })();
        return closing;
      },
    };
  } catch (error) {
    if (app) await app.locals.prepareShutdown().catch(() => undefined);
    server.close();
    database.close();
    ownership.close();
    throw error;
  }
}
