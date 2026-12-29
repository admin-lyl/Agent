import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { Express } from "express";
import { createDatabase } from "./infrastructure/database";
import { createApp } from "./serverApp";
import type { LocalModelDependencies } from "./modules/localModels/manager";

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
  const database = createDatabase(options.dataDirectory);
  const server = createServer();
  let closed = false;
  try {
    const app = createApp(database, options);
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
    let closing: Promise<void> | undefined;
    return {
      app, database, server, port,
      url: `http://${host === "0.0.0.0" ? "localhost" : host}:${port}`,
      close() {
        if (closing) return closing;
        if (closed) return Promise.resolve();
        if (!app.locals.beginShutdown()) {
          return Promise.reject(new Error("仍有生成、保存或状态核对任务，请等待完成，或先暂停制作、停止跟踪节点任务后再退出"));
        }
        closed = true;
        closing = (async () => {
          try {
            await app.locals.prepareShutdown();
            await new Promise<void>((resolve, reject) => {
              server.close((error) => {
                database.close();
                if (error) reject(error); else resolve();
              });
              server.closeAllConnections();
            });
          } catch (error) {
            closed = false;
            closing = undefined;
            app.locals.resumeAfterShutdown();
            throw error;
          }
        })();
        return closing;
      },
    };
  } catch (error) {
    server.close();
    database.close();
    throw error;
  }
}
