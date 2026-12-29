import {afterEach, expect, test} from "bun:test";
import {Database} from "bun:sqlite";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createDatabase} from "../src/infrastructure/database";

const directories: string[] = [];
const databases: Database[] = [];
const document = {
    nodes: [{
        id: "legacy-text",
        type: "text",
        position: {x: 12, y: 34},
        data: {text: "旧版画布必须保留"}
    }], edges: [], viewport: {x: 0, y: 0, zoom: 1}
};

function fixture() {
    const directory = mkdtempSync(join(tmpdir(), "h3-database-migration-"));
    directories.push(directory);
    const database = new Database(join(directory, "h3-video.sqlite"));
    database.exec("CREATE TABLE canvases (id TEXT PRIMARY KEY, name TEXT NOT NULL, canvas TEXT NOT NULL, updatedAt INTEGER NOT NULL)");
    database.query("INSERT INTO canvases VALUES (?, ?, ?, ?)").run("legacy-001", "旧版画布", JSON.stringify(document), 123456);
    database.close();
    return directory;
}

afterEach(() => {
    for (const database of databases.splice(0)) database.close();
    for (const directory of directories.splice(0)) rmSync(directory, {recursive: true, force: true});
});

test("legacy database migration preserves canvas contents, backups, and project identity across restart", () => {
    const directory = fixture();
    const database = createDatabase(directory);
    databases.push(database);
    const row = database.query("SELECT projectId, file, createdAt, updatedAt FROM canvases WHERE id=?").get("legacy-001") as {
        projectId: string;
        file: string;
        createdAt: number;
        updatedAt: number
    };
    expect(JSON.parse(readFileSync(row.file, "utf8"))).toMatchObject(document);
    expect(row.createdAt).toBe(123456);
    expect(row.updatedAt).toBe(123456);
    expect(JSON.parse(readFileSync(join(directory, "migration-backup/legacy-001.json"), "utf8"))).toEqual(document);
    const backups = database.query("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'canvases_legacy_%'").all() as {
        name: string
    }[];
    expect(backups).toHaveLength(1);
    expect(database.query(`SELECT canvas FROM ${backups[0]!.name} WHERE id=?`).get("legacy-001")).toEqual({canvas: JSON.stringify(document)});
    database.close();
    databases.pop();
    const reopened = createDatabase(directory);
    databases.push(reopened);
    expect(reopened.query("SELECT projectId, file, createdAt, updatedAt FROM canvases WHERE id=?").get("legacy-001")).toEqual(row);
    expect(reopened.query("SELECT COUNT(*) AS count FROM projects").get()).toEqual({count: 1});
});

test("an interrupted legacy migration leaves the original canvas table intact and can be retried", () => {
    const directory = fixture();
    const workspace = join(directory, "workspace");
    writeFileSync(workspace, "A file currently occupies the workspace path");
    expect(() => createDatabase(directory)).toThrow();
    const afterFailure = new Database(join(directory, "h3-video.sqlite"));
    databases.push(afterFailure);
    const columns = afterFailure.query("PRAGMA table_info(canvases)").all() as { name: string }[];
    expect(columns.map(column => column.name)).toContain("canvas");
    expect(afterFailure.query("SELECT canvas FROM canvases WHERE id=?").get("legacy-001")).toEqual({canvas: JSON.stringify(document)});
    expect(afterFailure.query("SELECT name FROM sqlite_master WHERE name LIKE 'canvases_legacy_%'").all()).toHaveLength(0);
    afterFailure.close();
    databases.pop();
    rmSync(workspace);
    mkdirSync(workspace);
    const retried = createDatabase(directory);
    databases.push(retried);
    const row = retried.query("SELECT file FROM canvases WHERE id=?").get("legacy-001") as { file: string };
    expect(JSON.parse(readFileSync(row.file, "utf8"))).toMatchObject(document);
    expect(retried.query("SELECT COUNT(*) AS count FROM projects").get()).toEqual({count: 1});
});
