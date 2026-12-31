import {mkdirSync, writeFileSync} from "node:fs";
import {resolve} from "node:path";
import {randomUUID} from "node:crypto";
import {Database} from "bun:sqlite";
import type {ProjectOwnership} from "./projectOwnership";
import {existsSync} from "node:fs";
import { assertProjectStorage, assertCanvasStorage } from './projectStorage';
import {createCanvasStore} from '../modules/canvas/canvasStore';
import {createCanvasService} from '../modules/canvas/canvasService';
import {
    emptyCanvas,
    getWorkspaceRoot,
    readProjectMeta,
    uniqueProjectDirectory,
    canvasFilePath,
    writeProjectMeta,
} from "../modules/project/workspace";

export function createDatabase(dataDirectory: string, ownership?: ProjectOwnership) {
    mkdirSync(dataDirectory, {recursive: true});
    const database = new Database(resolve(dataDirectory, "h3-video.sqlite"));
    try {
        if (database.query("SELECT name FROM sqlite_master WHERE type='table' AND name='projects'").get()) {
            for (const row of database.query('SELECT id,directory FROM projects').all() as { id: string; directory: string }[]) {
                if (existsSync(row.directory)) { ownership?.claim(row.directory); assertProjectStorage(database, row.directory, row.id); assertCanvasStorage(database, row.directory); }
            }
        }
        // Keep the legacy table and indexes usable if any schema or file migration
        // fails. Files already copied remain recoverable; the database can retry.
        database.transaction(() => initializeDatabase(database, dataDirectory, ownership)).immediate();
        const staged = database.query("SELECT name FROM sqlite_master WHERE type='table' AND name='canvas_migration_exports'").get();
        if (staged) {
            const store = createCanvasStore(database, (projectId, canvasId) => database.query('SELECT id,projectId,file FROM canvases WHERE id=? AND projectId=?').get(canvasId, projectId) as {id: string; projectId: string; file: string} | null);
            const service = createCanvasService(store);
            for (const row of database.query('SELECT * FROM canvas_migration_exports').all() as {projectId: string; canvasId: string; data: string}[]) {
                const record = database.query('SELECT file FROM canvases WHERE id=?').get(row.canvasId) as {file: string};
                if (store.pending(row.projectId, row.canvasId).length) service.recover(row.projectId, row.canvasId);
                if (!existsSync(record.file)) service.create(row.projectId, row.canvasId, JSON.parse(row.data));
                else service.read(row.projectId, row.canvasId);
                database.query('DELETE FROM canvas_migration_exports WHERE canvasId=?').run(row.canvasId);
            }
        }
        return database;
    } catch (error) {
        database.close();
        throw error;
    }
}

function initializeDatabase(database: Database, dataDirectory: string, ownership?: ProjectOwnership) {

    database.exec(`
        CREATE TABLE IF NOT EXISTS settings
        (
            key
            TEXT
            PRIMARY
            KEY,
            value
            TEXT
            NOT
            NULL
        );
        CREATE TABLE IF NOT EXISTS projects
        (
            id
            TEXT
            PRIMARY
            KEY,
            name
            TEXT
            NOT
            NULL,
            directory
            TEXT
            NOT
            NULL
            UNIQUE,
            createdAt
            INTEGER
            NOT
            NULL,
            updatedAt
            INTEGER
            NOT
            NULL,
            source
            TEXT
            NOT
            NULL
            DEFAULT
            'legacy',
            lastOpenedAt
            INTEGER
            NOT
            NULL
            DEFAULT
            0
        );
    `);
    const projectColumns = (database.query("PRAGMA table_info(projects)").all() as {
        name: string
    }[]).map((column) => column.name);
    if (!projectColumns.includes("source")) database.exec("ALTER TABLE projects ADD COLUMN source TEXT NOT NULL DEFAULT 'legacy'");
    if (!projectColumns.includes("lastOpenedAt")) database.exec("ALTER TABLE projects ADD COLUMN lastOpenedAt INTEGER NOT NULL DEFAULT 0");
    database.exec("UPDATE projects SET lastOpenedAt = updatedAt WHERE lastOpenedAt = 0");

    const tableExists = (name: string) =>
        !!database
            .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
            .get(name);
    const columnsOf = (name: string) =>
        (database.query(`PRAGMA table_info(${name})`).all() as { name: string }[]).map((column) => column.name);

    /**
     * 旧版本把画布 JSON 存在 canvases.canvas 列里。升级时把每个画布写成
     * <保存位置>/<项目>/canvases/<id>.json，再迁移索引表。
     */
    if (!tableExists("canvases")) {
        database.exec(`
            CREATE TABLE canvases
            (
                id        TEXT PRIMARY KEY,
                projectId TEXT    NOT NULL,
                name      TEXT    NOT NULL,
                file      TEXT    NOT NULL,
                createdAt INTEGER NOT NULL,
                updatedAt INTEGER NOT NULL
            );
        `);
    } else if (columnsOf("canvases").includes("canvas")) {
        const legacyRows = database.query("SELECT id, name, canvas, updatedAt FROM canvases").all() as {
            id: string;
            name: string;
            canvas: string;
            updatedAt: number;
        }[];
        // 迁移前把旧表整表改名保留，并把每份画布另存一份 JSON，避免迁移出错时丢数据。
        const backupTable = `canvases_legacy_${Date.now()}`;
        database.exec(`ALTER TABLE canvases RENAME TO ${backupTable}`);
        const backupDirectory = resolve(dataDirectory, "migration-backup");
        mkdirSync(backupDirectory, {recursive: true});
        for (const row of legacyRows) {
            try {
                writeFileSync(resolve(backupDirectory, `${row.id}.json`), row.canvas, "utf8");
            } catch {
                /* 备份失败不阻塞迁移 */
            }
        }
        database.exec(`
            CREATE TABLE canvases
            (
                id        TEXT PRIMARY KEY,
                projectId TEXT    NOT NULL,
                name      TEXT    NOT NULL,
                file      TEXT    NOT NULL,
                createdAt INTEGER NOT NULL,
                updatedAt INTEGER NOT NULL
            );
        `);

        if (legacyRows.length) {
            // Recover legacy files without selecting a workspace for future projects.
            const root = getWorkspaceRoot(database) || resolve(dataDirectory, "workspace");
            const directory = uniqueProjectDirectory(root, "我的项目");
            mkdirSync(directory, {recursive: true});
            ownership?.claim(directory);
            const existingMeta = readProjectMeta(directory);
            const meta = existingMeta ?? {id: randomUUID(), name: "我的项目", createdAt: Date.now()};
            if (!existingMeta) writeProjectMeta(directory, meta);
            database
                .query("INSERT OR IGNORE INTO projects (id, name, directory, createdAt, updatedAt, source, lastOpenedAt) VALUES (?, ?, ?, ?, ?, ?, ?)")
                .run(meta.id, meta.name, directory, meta.createdAt, Date.now(), "legacy", Date.now());
            const insertCanvas = database.query(
                "INSERT INTO canvases (id, projectId, name, file, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)",
            );
            for (const row of legacyRows) {
                let document: unknown = emptyCanvas();
                try {
                    document = JSON.parse(row.canvas);
                } catch {
                    /* 损坏的旧画布写入空画布，避免启动失败 */
                }
                const file = canvasFilePath(directory, row.id);
                insertCanvas.run(row.id, meta.id, row.name, file, row.updatedAt, row.updatedAt);
                database.exec('CREATE TABLE IF NOT EXISTS canvas_migration_exports (canvasId TEXT PRIMARY KEY,projectId TEXT NOT NULL,data TEXT NOT NULL)');
                database.query('INSERT INTO canvas_migration_exports VALUES(?,?,?)').run(row.id, meta.id, JSON.stringify(document));
            }
        }
    }

}
