import type {Database} from 'bun:sqlite';
import {createHash, randomUUID} from 'node:crypto';
import {closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {canvasResultsOnlyChange} from './canvasMerge';

export type CanvasDocument = {nodes?: any[]; edges?: any[]; viewport?: any; meta?: Record<string, any>; [key: string]: any};
export type CanvasRecord = {id: string; projectId: string; file: string};
export type CanvasReceipt = {commandId: string; documentRevision: number; revision: number; contentHash: string; updatedAt: number; document?: CanvasDocument};
type Head = {revision: number; contentHash: string; marker: string | null};
type Command = {commandId: string; inputFingerprint: string; source?: string; beforeRevision: number; beforeHash: string; beforeMarker: string | null; effect?: string | null;
    afterRevision: number; afterHash: string; afterMarker: string; candidatePath: string; status: string; result: string};
type Options = {fault?: (stage: 'candidate' | 'prepared' | 'replaced' | 'receipt') => void; touch?: (projectId: string, canvasId: string, time: number) => void; applyEffect?: (projectId: string, commandId: string, effect: unknown) => void};
const error = (errorCode: string, message: string, status = 409) => Object.assign(Error(message), {errorCode, status});
const clean = <T>(value: T): T => JSON.parse(JSON.stringify(value));
function canonical(value: any): any {
    return Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
        ? Object.fromEntries(Object.keys(value).sort().filter(key => value[key] !== undefined).map(key => [key, canonical(value[key])])) : value;
}
export const canvasFingerprint = (value: unknown) => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
export function canvasContentHash(document: CanvasDocument) {
    const value = clean(document); value.meta ||= {}; delete value.meta.writeCommit;
    for (const node of value.nodes || []) for (const key of ['selected', 'dragging', 'resizing', 'dimensions', 'computedPosition', 'handleBounds']) delete node[key];
    for (const edge of value.edges || []) delete edge.selected;
    return canvasFingerprint(value);
}
const marker = (document: CanvasDocument) => document.meta?.writeCommit ? JSON.stringify(canonical(document.meta.writeCommit)) : null;

export function createCanvasStore(db: Database, resolveCanvas: (projectId: string, canvasId: string) => CanvasRecord | null, options: Options = {}) {
    db.exec(`CREATE TABLE IF NOT EXISTS canvas_commands (
        projectId TEXT NOT NULL, canvasId TEXT NOT NULL, commandId TEXT NOT NULL, inputFingerprint TEXT NOT NULL,
        beforeRevision INTEGER NOT NULL, beforeHash TEXT NOT NULL, afterRevision INTEGER NOT NULL, afterHash TEXT NOT NULL,
        candidatePath TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'unknown', status TEXT NOT NULL, result TEXT, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL,
        PRIMARY KEY(projectId,canvasId,commandId));
        CREATE TABLE IF NOT EXISTS canvas_heads (projectId TEXT NOT NULL,canvasId TEXT NOT NULL,revision INTEGER NOT NULL,contentHash TEXT NOT NULL,marker TEXT,PRIMARY KEY(projectId,canvasId));
        CREATE TABLE IF NOT EXISTS canvas_storage_identity (id INTEGER PRIMARY KEY CHECK(id=1),storageId TEXT NOT NULL);`);
    const columns = (db.query('PRAGMA table_info(canvas_commands)').all() as {name: string}[]).map(row => row.name);
    for (const column of ['beforeMarker', 'afterMarker', 'effect']) if (!columns.includes(column)) db.exec('ALTER TABLE canvas_commands ADD COLUMN ' + column + ' TEXT');
    if (!columns.includes('source')) db.exec("ALTER TABLE canvas_commands ADD COLUMN source TEXT NOT NULL DEFAULT 'unknown'");
    db.exec('CREATE TABLE IF NOT EXISTS canvas_revision_snapshots (projectId TEXT NOT NULL, canvasId TEXT NOT NULL, revision INTEGER NOT NULL, source TEXT NOT NULL, document TEXT NOT NULL, PRIMARY KEY(projectId,canvasId,revision))');
    db.query('INSERT OR IGNORE INTO canvas_storage_identity VALUES(1,?)').run(randomUUID());
    const storageId = (db.query('SELECT storageId FROM canvas_storage_identity WHERE id=1').get() as {storageId: string}).storageId;
    const head = (projectId: string, canvasId: string) => db.query('SELECT * FROM canvas_heads WHERE projectId=? AND canvasId=?').get(projectId, canvasId) as Head | null;
    const lookup = (projectId: string, canvasId: string, commandId: string) => db.query('SELECT * FROM canvas_commands WHERE projectId=? AND canvasId=? AND commandId=?').get(projectId, canvasId, commandId) as Command | null;
    const pending = (projectId: string, canvasId: string) => db.query("SELECT * FROM canvas_commands WHERE projectId=? AND canvasId=? AND status IN ('prepared','unknown') ORDER BY rowid").all(projectId, canvasId) as Command[];
    function remember(projectId: string, canvasId: string, revision: number, source: string, document: CanvasDocument) {
        const json = JSON.stringify(document);
        // A missing/expired/large baseline disables reconciliation; it never weakens CAS.
        if (Buffer.byteLength(json) <= 2 * 1024 * 1024) db.query('INSERT OR IGNORE INTO canvas_revision_snapshots VALUES(?,?,?,?,?)').run(projectId, canvasId, revision, source, json);
        db.query('DELETE FROM canvas_revision_snapshots WHERE projectId=? AND canvasId=? AND revision<?').run(projectId, canvasId, revision - 31);
    }
    function canvas(projectId: string, canvasId: string) {
        const result = resolveCanvas(projectId, canvasId);
        if (!result || result.projectId !== projectId) throw error('CANVAS_NOT_FOUND', '画布不存在或不属于当前项目', 404);
        return result;
    }
    function raw(projectId: string, canvasId: string) {
        const target = canvas(projectId, canvasId);
        if (!existsSync(target.file)) throw error('CANVAS_WRITE_UNKNOWN', '画布文件缺失，请先恢复核对', 503);
        try { return JSON.parse(readFileSync(target.file, 'utf8')) as CanvasDocument; }
        catch { throw error('CANVAS_WRITE_UNKNOWN', '画布文件无法解析，请先恢复核对', 503); }
    }
    function ready(projectId: string, canvasId: string) {
        if (pending(projectId, canvasId).length) throw error('CANVAS_WRITE_UNKNOWN', '画布存在未决写入，请先恢复核对', 503);
    }
    function read(projectId: string, canvasId: string) {
        ready(projectId, canvasId);
        const document = raw(projectId, canvasId), hash = canvasContentHash(document), savedMarker = marker(document);
        let info = head(projectId, canvasId);
        if (!info) {
            if (savedMarker) throw error('CANVAS_STORAGE_CONFLICT', '画布提交身份来自其他存储或未知提交，请先显式恢复核对');
            info = {revision: 0, contentHash: hash, marker: null};
            db.query('INSERT INTO canvas_heads VALUES(?,?,?,?,?)').run(projectId, canvasId, 0, hash, null);
        }
        if (hash !== info.contentHash || savedMarker !== info.marker) throw error('CANVAS_WRITE_UNKNOWN', '画布文件与数据库提交身份无法核对，请先恢复', 503);
        remember(projectId, canvasId, info.revision, 'baseline', document);
        return {document, revision: info.revision, contentHash: hash};
    }
    function replay(projectId: string, canvasId: string, commandId: string, fingerprint: string) {
        const old = lookup(projectId, canvasId, commandId);
        if (!old) return;
        if (old.inputFingerprint !== fingerprint) throw error('CANVAS_COMMAND_CONFLICT', '同一 commandId 不能用于不同内容或输入版本');
        if (old.status === 'applied') return {...JSON.parse(old.result) as CanvasReceipt, replay: true};
        if (old.status === 'aborted') throw error('CANVAS_COMMAND_ABORTED', '此画布命令已中止，请核对最新内容后重新提交');
        throw error('CANVAS_WRITE_UNKNOWN', '此画布命令结果未决，请先恢复核对', 503);
    }
    function applied(projectId: string, canvasId: string, row: Pick<Command, 'commandId' | 'afterRevision' | 'afterHash' | 'afterMarker' | 'result' | 'effect' | 'source'> & {document: CanvasDocument}) {
        const result = JSON.parse(row.result) as CanvasReceipt;
        if (row.effect) {
            if (!options.applyEffect) throw error('CANVAS_EFFECT_PENDING', '画布关联状态尚未核对', 503);
            options.applyEffect(projectId, row.commandId, JSON.parse(row.effect));
        }
        db.transaction(() => {
            db.query('UPDATE canvas_commands SET status=?,updatedAt=? WHERE projectId=? AND canvasId=? AND commandId=?').run('applied', Date.now(), projectId, canvasId, row.commandId);
            db.query('INSERT INTO canvas_heads VALUES(?,?,?,?,?) ON CONFLICT(projectId,canvasId) DO UPDATE SET revision=excluded.revision,contentHash=excluded.contentHash,marker=excluded.marker')
                .run(projectId, canvasId, row.afterRevision, row.afterHash, row.afterMarker);
            remember(projectId, canvasId, row.afterRevision, row.source || 'unknown', row.document);
            options.touch?.(projectId, canvasId, result.updatedAt);
        }).immediate();
    }
    function commit(input: {projectId: string; canvasId: string; commandId: string; document: CanvasDocument; expectedRevision?: number; source?: string; inputFingerprint?: string; skipUnchanged?: boolean; create?: boolean; effect?: unknown; returnDocument?: boolean}) {
        if (db.inTransaction) throw error('CANVAS_TRANSACTION_NESTED', '画布命令不能嵌套在外部数据库事务中');
        const {projectId, canvasId, commandId} = input;
        if (!/^[0-9a-f-]{36}$/i.test(commandId)) throw error('CANVAS_COMMAND_REQUIRED', '缺少有效画布命令标识');
        const fingerprint = input.inputFingerprint || canvasFingerprint({source: input.source || 'unknown', expectedRevision: input.expectedRevision, document: input.document});
        const old = replay(projectId, canvasId, commandId, fingerprint); if (old) return old;
        const creating = input.create && !existsSync(canvas(projectId, canvasId).file);
        if (creating && head(projectId, canvasId)) throw error('CANVAS_WRITE_UNKNOWN', '已登记画布文件缺失，不能覆盖重建', 503);
        const current = creating ? {document: {} as CanvasDocument, revision: -1, contentHash: ''} : read(projectId, canvasId);
        if (input.expectedRevision !== undefined && current.revision !== input.expectedRevision) throw error('CANVAS_REVISION_CONFLICT', '画布已更新，请刷新后重试；本地草稿已保留');
        const document = clean(input.document); document.meta ||= {}; delete document.meta.writeCommit;
        const afterHash = canvasContentHash(document);
        const receiptDocument = clean(document);
        if (!input.effect && input.skipUnchanged && current.contentHash === afterHash) return {commandId: current.document.meta?.writeCommit?.commandId || commandId, revision: current.revision, documentRevision: current.revision, contentHash: afterHash, updatedAt: Date.now(), replay: false};
        const revision = current.revision + 1, commitId = randomUUID();
        document.meta.writeCommit = {storageId, projectId, canvasId, commandId, commitId, documentRevision: revision, contentHash: afterHash};
        const afterMarker = marker(document)!, result: CanvasReceipt = {commandId, revision, documentRevision: revision, contentHash: afterHash, updatedAt: Date.now(), ...(input.returnDocument ? {document: receiptDocument} : {})};
        const candidate = join(dirname(canvas(projectId, canvasId).file), '.canvas-' + commitId + '.candidate');
        mkdirSync(dirname(candidate), {recursive: true});
        const fd = openSync(candidate, 'wx', 0o600);
        try { writeFileSync(fd, JSON.stringify(document, null, 2)); fsyncSync(fd); } finally { closeSync(fd); }
        options.fault?.('candidate');
        const effect = input.effect ? JSON.stringify(input.effect) : null;
        db.query('INSERT INTO canvas_commands(projectId,canvasId,commandId,inputFingerprint,beforeRevision,beforeHash,beforeMarker,afterRevision,afterHash,afterMarker,candidatePath,status,result,createdAt,updatedAt,effect,source) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
            .run(projectId, canvasId, commandId, fingerprint, current.revision, current.contentHash, marker(current.document), revision, afterHash, afterMarker, candidate, 'prepared', JSON.stringify(result), result.updatedAt, result.updatedAt, effect, input.source || 'unknown');
        try {
            options.fault?.('prepared');
            renameSync(candidate, canvas(projectId, canvasId).file);
            options.fault?.('replaced'); options.fault?.('receipt');
            applied(projectId, canvasId, {commandId, afterRevision: revision, afterHash, afterMarker, result: JSON.stringify(result), effect, source: input.source, document});
        } catch (cause) { throw Object.assign(error('CANVAS_WRITE_UNKNOWN', '画布提交结果待核对，已暂停此画布写入', 503), {cause}); }
        return {...result, replay: false};
    }
    function recover(projectId: string, canvasId: string) {
        for (const row of pending(projectId, canvasId)) {
            if (row.beforeRevision === -1 && !existsSync(canvas(projectId, canvasId).file)) {
                db.query('UPDATE canvas_commands SET status=?,updatedAt=? WHERE projectId=? AND canvasId=? AND commandId=?').run('aborted', Date.now(), projectId, canvasId, row.commandId);
                continue;
            }
            let document: CanvasDocument;
            try { document = raw(projectId, canvasId); } catch {
                db.query('UPDATE canvas_commands SET status=? WHERE projectId=? AND canvasId=? AND commandId=?').run('unknown', projectId, canvasId, row.commandId); continue;
            }
            const hash = canvasContentHash(document), savedMarker = marker(document);
            if (hash === row.afterHash && savedMarker === row.afterMarker && row.result) applied(projectId, canvasId, {...row, document});
            else if (hash === row.beforeHash && savedMarker === (row.beforeMarker || null)) db.query('UPDATE canvas_commands SET status=?,updatedAt=? WHERE projectId=? AND canvasId=? AND commandId=?').run('aborted', Date.now(), projectId, canvasId, row.commandId);
            else db.query('UPDATE canvas_commands SET status=?,updatedAt=? WHERE projectId=? AND canvasId=? AND commandId=?').run('unknown', Date.now(), projectId, canvasId, row.commandId);
        }
        if (!existsSync(canvas(projectId, canvasId).file) && !head(projectId, canvasId) && !pending(projectId, canvasId).length)
            return {document: {} as CanvasDocument, revision: -1, contentHash: ''};
        return read(projectId, canvasId);
    }
    function reconciliationBase(projectId: string, canvasId: string, fromRevision: number, currentRevision: number) {
        if (!Number.isInteger(fromRevision) || fromRevision < 0 || fromRevision >= currentRevision || currentRevision - fromRevision > 31) return;
        const saved = db.query('SELECT document FROM canvas_revision_snapshots WHERE projectId=? AND canvasId=? AND revision=?').get(projectId, canvasId, fromRevision) as {document: string} | null;
        if (!saved) return;
        const rows = db.query("SELECT source,beforeRevision,beforeHash,afterRevision,afterHash FROM canvas_commands WHERE projectId=? AND canvasId=? AND status='applied' AND afterRevision>? AND afterRevision<=? ORDER BY afterRevision").all(projectId, canvasId, fromRevision, currentRevision) as Pick<Command, 'source' | 'beforeRevision' | 'beforeHash' | 'afterRevision' | 'afterHash'>[];
        const trusted = new Set(['video-rework.publish', 'generation.publish', 'production.sync', 'agent.sync', 'canvas.projection']);
        const document = JSON.parse(saved.document) as CanvasDocument;
        let revision = fromRevision, hash = canvasContentHash(document);
        let previous = document;
        for (const row of rows) {
            if (!trusted.has(row.source || '') || row.beforeRevision !== revision || row.beforeHash !== hash || row.afterRevision !== revision + 1) return;
            const snapshot = db.query('SELECT document FROM canvas_revision_snapshots WHERE projectId=? AND canvasId=? AND revision=?').get(projectId, canvasId, row.afterRevision) as {document: string} | null;
            if (!snapshot) return;
            const next = JSON.parse(snapshot.document) as CanvasDocument;
            if (canvasContentHash(next) !== row.afterHash || !canvasResultsOnlyChange(previous, next)) return;
            previous = next;
            revision = row.afterRevision; hash = row.afterHash;
        }
        if (revision === currentRevision && head(projectId, canvasId)?.contentHash === hash) return document;
    }
    return {read, replay, commit, recover, pending, reconciliationBase, contentHash: canvasContentHash,
        hasPending: () => !!db.query("SELECT 1 FROM canvas_commands WHERE status IN ('prepared','unknown') LIMIT 1").get()};
}
