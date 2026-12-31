import type {Database} from 'bun:sqlite';
import {randomUUID} from 'node:crypto';
import {closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import type {AgentState} from '@h3-video/shared/agentProject';
import {agentArtifactsSchema} from './runtime/schema';
import {modelError} from '../models/modelStore';
import { assertProjectStorage } from '../../infrastructure/projectStorage';
import type {CanvasAssetState} from '../canvas/taskInputs';

export type AgentStateStore = ReturnType<typeof createAgentStateStore>;

type StorageMeta = { storageId: string; stateRevision: number; commitId: string };
type Row = { data: string };
type Meta = StorageMeta & { candidatePath: string; mirroredRevision: number; mirroredCommitId: string };
type Options = {
    db: Database; project: (id: string) => { id: string; directory: string }; touch: (id: string) => void;
    normalizeSettings: (value: any) => AgentState['settings'];
    fault?: (stage: 'prepare' | 'transaction' | 'mirror' | 'mirrorCommitted') => void;
};

export function createAgentStateStore(d: Options) {
    const db = d.db;
    db.exec(`CREATE TABLE IF NOT EXISTS agent_projects
             (
                 projectId
                 TEXT
                 PRIMARY
                 KEY,
                 data
                 TEXT
                 NOT
                 NULL
             );
    CREATE TABLE IF NOT EXISTS agent_creations
    (
        requestId
        TEXT
        PRIMARY
        KEY,
        fingerprint
        TEXT
        NOT
        NULL,
        projectId
        TEXT
        NOT
        NULL
    );
    CREATE TABLE IF NOT EXISTS agent_storage_identity
    (
        id
        INTEGER
        PRIMARY
        KEY
        CHECK
    (
        id=
        1
    ),storageId TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS agent_runtime_meta
    (
        projectId
        TEXT
        PRIMARY
        KEY,
        storageId
        TEXT
        NOT
        NULL,
        stateRevision
        INTEGER
        NOT
        NULL,
        commitId
        TEXT
        NOT
        NULL,
        candidatePath
        TEXT
        NOT
        NULL,
        mirroredRevision
        INTEGER
        NOT
        NULL
    );`);
    if (!(db.query('PRAGMA table_info(agent_runtime_meta)').all() as { name: string }[]).some(column => column.name === 'mirroredCommitId')) db.exec("ALTER TABLE agent_runtime_meta ADD COLUMN mirroredCommitId TEXT NOT NULL DEFAULT ''");
    db.query("UPDATE agent_runtime_meta SET mirroredCommitId=commitId WHERE mirroredRevision=stateRevision AND mirroredCommitId=''").run();
    db.query('INSERT OR IGNORE INTO agent_storage_identity VALUES(1,?)').run(randomUUID());
    const storageId = (db.query('SELECT storageId FROM agent_storage_identity WHERE id=1').get() as {
        storageId: string
    }).storageId;
    const rawRead = (id: string) => db.query('SELECT data FROM agent_projects WHERE projectId=?').get(id) as Row | null;
    const meta = (id: string) => db.query('SELECT * FROM agent_runtime_meta WHERE projectId=?').get(id) as Meta | null;
    const legacyRead = (id: string) => db.query("SELECT name FROM sqlite_master WHERE type='table' AND name='drama_projects'").get()
        ? db.query('SELECT data FROM drama_projects WHERE projectId=?').get(id) as Row | null : null;
    const pending = (id: string) => Object.assign(modelError('AGENT_MIRROR_PENDING', '项目副本待同步，请核对存储后重试同步；已提交内容保留', 503), {
        committed: true,
        projectId: id
    });

    function assertReady(id: string) {
        const info = meta(id);
        if (info && info.mirroredRevision !== info.stateRevision) throw pending(id);
    }

    function repair(id: string) {
        const info = meta(id);
        if (!info || info.mirroredRevision === info.stateRevision) return;
        assertProjectStorage(db, d.project(id).directory, id);
        const row = rawRead(id);
        if (!row) throw modelError('AGENT_STATE_UNKNOWN', '项目提交记录缺失，已停止写入', 409);
        const directory = join(d.project(id).directory, '.agent');
        const candidate = join(directory, `state-${info.commitId}.candidate`), mirror = join(directory, 'state.json');
        if (candidate !== info.candidatePath) throw modelError('AGENT_STATE_UNKNOWN', '项目候选副本位置无效，已停止写入', 409);
        if (!existsSync(mirror) || readFileSync(mirror, 'utf8') !== row.data) {
            if (!existsSync(candidate) || readFileSync(candidate, 'utf8') !== row.data) throw modelError('AGENT_STATE_UNKNOWN', '项目候选副本与已提交状态不一致，已停止写入', 409);
            d.fault?.('mirror');
            renameSync(candidate, mirror);
            d.fault?.('mirrorCommitted');
        }
        db.query('UPDATE agent_runtime_meta SET mirroredRevision=?,mirroredCommitId=? WHERE projectId=? AND commitId=?').run(info.stateRevision, info.commitId, id, info.commitId);
    }

    function commit(state: AgentState): AgentState {
        const project = d.project(state.projectId), prior = meta(state.projectId);
        assertProjectStorage(db, project.directory, state.projectId);
        assertReady(state.projectId);
        if ((state.storage?.stateRevision ?? 0) !== (prior?.stateRevision ?? 0)) throw modelError('AGENT_STATE_CONFLICT', '项目状态已变化，请读取最新状态后重试', 409);
        if (prior && (state.storage?.storageId !== prior.storageId || state.storage?.commitId !== prior.commitId)) throw modelError('AGENT_STATE_CONFLICT', '项目提交身份已变化，请读取最新状态后重试', 409);
        const file = join(project.directory, '.agent', 'state.json');
        if (prior && !existsSync(file)) throw modelError('AGENT_STATE_UNKNOWN', '项目已提交副本缺失，已停止写入，请先恢复核对', 409);
        if (prior && existsSync(file)) {
            const mirror = JSON.parse(readFileSync(file, 'utf8')) as AgentState;
            if (mirror.storage && (mirror.storage.storageId !== storageId || mirror.storage.commitId !== prior.commitId)) throw modelError('AGENT_STORAGE_CONFLICT', '项目副本来自其他存储或提交，请先显式核对导入，不能覆盖', 409);
        }
        const value = structuredClone(state);
        delete value.mirrorPending;
        delete value.controlReceipt;
        const previous = rawRead(state.projectId);
        const previousState = previous ? JSON.parse(previous.data) as AgentState : undefined;
        if (value.run) {
            const priorRun = previousState?.run?.id === value.run.id ? previousState.run : previousState?.runs?.find(run => run.id === value.run!.id);
            value.run.attemptId ||= value.run.loop?.attemptId;
            for (const checkpoint of value.run.checkpoints || []) checkpoint.id ||= randomUUID();
            const fingerprint = (run: NonNullable<AgentState['run']>) => JSON.stringify([run.status, run.attemptId, run.confirmationInvalidated, run.checkpoints?.map(item => [item.id, item.signature, item.status])]);
            value.run.controlRevision = priorRun
                ? Math.max(value.run.controlRevision || 0, (priorRun.controlRevision || 0) + Number(fingerprint(priorRun) !== fingerprint(value.run)))
                : Math.max(1, value.run.controlRevision || 0);
            const runs = value.runs ||= [], index = runs.findIndex(run => run.id === value.run!.id);
            if (index < 0) runs.push(structuredClone(value.run)); else runs[index] = structuredClone(value.run);
        }
        value.updatedAt = Date.now();
        value.storage = {storageId, stateRevision: (prior?.stateRevision ?? 0) + 1, commitId: randomUUID()};
        const dir = join(project.directory, '.agent');
        mkdirSync(dir, {recursive: true});
        const candidate = join(dir, `state-${value.storage.commitId}.candidate`), json = JSON.stringify(value);
        d.fault?.('prepare');
        const fd = openSync(candidate, 'wx', 0o600);
        try {
            writeFileSync(fd, json, 'utf8');
            fsyncSync(fd);
        } finally {
            closeSync(fd);
        }
        db.transaction(() => {
            const current = meta(state.projectId);
            if ((current?.stateRevision ?? 0) !== (prior?.stateRevision ?? 0)) throw modelError('AGENT_STATE_CONFLICT', '项目状态已变化，请读取最新状态后重试', 409);
            d.fault?.('transaction');
            db.query('INSERT INTO agent_projects VALUES(?,?) ON CONFLICT(projectId) DO UPDATE SET data=excluded.data').run(state.projectId, json);
            db.query('INSERT INTO agent_runtime_meta(projectId,storageId,stateRevision,commitId,candidatePath,mirroredRevision,mirroredCommitId) VALUES(?,?,?,?,?,?,?) ON CONFLICT(projectId) DO UPDATE SET storageId=excluded.storageId,stateRevision=excluded.stateRevision,commitId=excluded.commitId,candidatePath=excluded.candidatePath,mirroredRevision=excluded.mirroredRevision,mirroredCommitId=excluded.mirroredCommitId')
                .run(state.projectId, storageId, value.storage!.stateRevision, value.storage!.commitId, candidate, prior?.mirroredRevision ?? 0, prior?.mirroredCommitId ?? '');
            d.touch(state.projectId);
        }).immediate();
        Object.assign(state, value);
        try {
            repair(state.projectId);
        } catch (cause) {
            throw Object.assign(pending(state.projectId), {cause});
        }
        return state;
    }

    function upgrade(state: AgentState) {
        if (state.assistantVersion === 1 && state.conversations?.length) return state;
        if (state.assistantVersion !== 1) {
            const dir = join(d.project(state.projectId).directory, '.agent', 'migration-backups');
            mkdirSync(dir, {recursive: true});
            const file = join(dir, 'before-unified-assistant.json');
            if (!existsSync(file)) writeFileSync(file, JSON.stringify(state), {flag: 'wx'});
            state.assistantVersion = 1;
            state.conversation = {id: 'default', title: '默认对话'};
            state.canvasMode = 'managed';
            state.canvasPublished = true;
            state.workspaces = {};
            state.proposals = [];
            for (const message of state.messages) {
                message.canvasId ||= state.canvasId;
            }
            if (state.run) {
                state.run.conversationId ||= 'default';
                state.run.canvasId ||= state.canvasId;
                state.run.executionMode ||= state.settings.mode;
                state.run.settings ||= structuredClone(state.settings);
            }
            state.settings.executionMode = 'plan';
        }
        state.conversations = [{
            id: 'default',
            title: state.conversation?.title || '默认对话',
            createdAt: state.messages[0]?.createdAt || state.updatedAt,
            updatedAt: state.messages.at(-1)?.createdAt || state.updatedAt
        }];
        for (const message of state.messages) message.conversationId ||= 'default';
        state.runs ||= state.run ? [structuredClone(state.run)] : [];
        commit(state);
        return state;
    }

    function read(id: string): AgentState {
        const project = d.project(id), row = rawRead(id);
        assertProjectStorage(db, project.directory, id);
        const committed = meta(id);
        if (committed && committed.mirroredRevision === committed.stateRevision && !existsSync(join(project.directory, '.agent/state.json'))) throw modelError('AGENT_STATE_UNKNOWN', '项目已提交副本缺失，请先恢复核对', 409);
        if (!row && meta(id)) throw modelError('AGENT_STATE_UNKNOWN', '项目提交记录缺失，已停止写入', 409);
        if (row) {
            const state = upgrade(JSON.parse(row.data));
            if (meta(id)?.mirroredRevision !== meta(id)?.stateRevision) state.mirrorPending = true;
            return state;
        }
        const file = join(project.directory, '.agent', 'state.json');
        if (existsSync(file)) {
            const state = JSON.parse(readFileSync(file, 'utf8')) as AgentState;
            if (state.projectId !== id) throw modelError('PROJECT_ID_MISMATCH', '项目标识不一致');
            if (state.storage?.storageId && state.storage.storageId !== storageId) throw modelError('AGENT_STORAGE_CONFLICT', '项目来自其他存储，请先显式导入核对', 409);
            upgrade(state);
            commit(state);
            return state;
        }
        const legacyFile = join(project.directory, '.drama', 'state.json'), legacy = legacyRead(id);
        if (!legacy && !existsSync(legacyFile)) throw modelError('AGENT_NOT_FOUND', '此画布尚未建立 Agent 工程', 404);
        const old = JSON.parse(legacy?.data || readFileSync(legacyFile, 'utf8'));
        if (old.projectId !== id) throw modelError('PROJECT_ID_MISMATCH', '项目标识不一致');
        const state: AgentState = {
            version: 1,
            projectId: id,
            canvasId: old.canvasId,
            revision: old.revision || 0,
            settings: d.normalizeSettings(old.settings),
            artifacts: agentArtifactsSchema.parse(old.artifacts),
            references: old.references || [],
            messages: old.messages || [],
            tasks: (old.batches || []).flatMap((b: any) => b.items.map((t: any) => ({
                ...t,
                targetId: t.shotId,
                kind: t.taskType,
                signature: 'legacy',
                requestId: t.clientRequestId,
                createdAt: b.createdAt
            }))),
            selections: {},
            updatedAt: Date.now()
        };
        for (const [shotId, taskId] of Object.entries(old.selections || {})) state.selections['video:' + shotId] = String(taskId);
        return upgrade(state);
    }

    function readCanvasAssets(projectId: string, canvasId: string): CanvasAssetState | undefined {
        const project = d.project(projectId);
        if (!existsSync(project.directory) || !has(projectId)) return;
        const root = read(projectId), space = root.canvasId === canvasId ? root : root.workspaces?.[canvasId];
        // read() returns a detached committed snapshot; never activate a workspace or expose commit authority.
        return {
            projectId, canvasId, settings: root.settings, references: root.references,
            artifacts: space?.artifacts || agentArtifactsSchema.parse({title: '', script: '', shots: []}),
            tasks: space?.tasks || [], selections: space?.selections || {}
        };
    }

    function has(id: string) {
        const p = d.project(id);
        return !!rawRead(id) || !!legacyRead(id) || existsSync(join(p.directory, '.agent/state.json')) || existsSync(join(p.directory, '.drama/state.json'));
    }

    return {
        readCanvasAssets, has,
        read, commit, rawRead, repair, assertReady, storageId,
        hasPendingMirrors: () => !!db.query('SELECT 1 FROM agent_runtime_meta WHERE mirroredRevision<>stateRevision LIMIT 1').get(),
        isReady(id: string) {
            const info = meta(id);
            return !info || info.mirroredRevision === info.stateRevision;
        }
    };
}
