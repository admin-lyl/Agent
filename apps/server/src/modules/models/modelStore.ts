import type {Database} from "bun:sqlite";
import {createCipheriv, createDecipheriv, randomBytes, randomUUID} from "node:crypto";
import {existsSync, mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {z} from "zod";
import {getSetting, setSetting} from "../project/workspace";

export type TaskType = "text" | "image" | "video";
export const customImageJsonAdapter = "custom-image-json";
export const customImageJsonDefaults = {
    endpoint: "api/generate",
    probePath: "health",
    requestFields: {
        prompt: "prompt",
        negativePrompt: "negative_prompt",
        width: "width",
        height: "height",
        steps: "steps",
        guidanceScale: "guidance_scale",
        seed: "seed",
    },
    parameterDefaults: {
        steps: 40,
        guidanceScale: 4,
        seed: -1,
    },
    fixedParams: {},
    responseBase64Path: "image_base64",
    responseUrlPath: "url",
    responseMimeType: "image/png",
} as const;
export const adapters = [
    {id: "openai-chat", label: "OpenAI Chat Completions", taskType: "text", implemented: true},
    {id: "anthropic-messages", label: "Anthropic Messages", taskType: "text", implemented: true},
    {id: "local-qwen-storyboard", label: "本地 Qwen 分镜服务", taskType: "text", implemented: true},
    {id: "comfyui-h3-video", label: "ComfyUI · MiniMax H3", taskType: "video", implemented: true},
    {id: "siliconflow-video", label: "SiliconFlow 视频", taskType: "video", implemented: true},
    {id: "h3-public-video", label: "H3 公网视频", taskType: "video", implemented: true},
    {id: "comfyui-checkpoint-image", label: "ComfyUI · Checkpoint 图片", taskType: "image", implemented: true},
    {id: "siliconflow-image", label: "SiliconFlow 图片", taskType: "image", implemented: true},
    {id: "openai-images", label: "OpenAI Images", taskType: "image", implemented: true},
    {id: customImageJsonAdapter, label: "自定义同步 JSON 图片", taskType: "image", implemented: true},
];

export function modelError(code: string, message: string, status = 400) {
    return Object.assign(new Error(message), {errorCode: code, status});
}

export function restoreMaskedHeaders(headers: Record<string, string>, saved: Record<string, string>) {
    return Object.fromEntries(Object.entries(headers).map(([name, value]) => {
        if (value !== "••••••") return [name, value];
        const previousName = Object.keys(saved).find(key => key.toLowerCase() === name.toLowerCase());
        if (!previousName) throw modelError("CREDENTIAL_REQUIRED", "自定义认证头没有已保存的密钥，请填写真实值或移除该字段");
        return [name, saved[previousName]];
    }));
}

export function normalizeBaseUrl(value: string) {
    let url: URL;
    try {
        url = new URL(value.trim());
    } catch {
        throw modelError("INVALID_URL", "请输入有效的 HTTP/HTTPS 服务地址");
    }
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw modelError("INVALID_URL", "服务地址不能包含认证信息、查询参数或片段");
    return url.toString().replace(/\/+$/, "");
}

export const routeSchema = z.object({
    taskType: z.enum(["text", "image", "video"]),
    adapterType: z.string().refine(value => adapters.some(item => item.id === value), "尚未支持该适配器"),
    baseUrlOverride: z.string().trim().optional(),
    params: z.record(z.string(), z.unknown()).default({}),
    enabled: z.boolean().default(true),
}).refine(value => adapters.some(item => item.id === value.adapterType && item.taskType === value.taskType), "模型类型与适配器不匹配");
export const modelSchema = z.object({
    displayName: z.string().trim().min(1).max(200), modelKey: z.string().trim().min(1).max(200),
    enabled: z.boolean().default(true), routes: z.array(routeSchema).min(1).max(3),
}).refine(value => new Set(value.routes.map(route => route.taskType)).size === value.routes.length, "同一模型不能重复添加相同能力");
export const providerSchema = z.object({
    name: z.string().trim().min(1).max(200),
    providerType: z.string().max(100).default("custom"),
    location: z.enum(["local", "self-hosted", "cloud"]).default("cloud"),
    baseUrl: z.string().trim().min(1).max(2048),
    authType: z.enum(["none", "bearer", "anthropic-api-key"]).default("bearer"),
    credentialAction: z.enum(["keep", "replace", "clear"]).default("keep"),
    credential: z.string().max(8192).optional(),
    headers: z.record(z.string(), z.string().max(8192)).default({}),
    timeoutMs: z.number().int().min(1000).max(3600000).default(120000),
    enabled: z.boolean().default(true),
    models: z.array(modelSchema).max(500).optional(),
});
export type ModelRoute = z.infer<typeof routeSchema> & { id: string };
export type ModelRecord = Omit<z.infer<typeof modelSchema>, "routes"> & {
    id: string;
    providerId: string;
    routes: ModelRoute[];
    providerName?: string;
    location?: string;
    providerEnabled?: boolean
};
export type ProviderRecord = Omit<z.infer<typeof providerSchema>, "credential" | "credentialAction" | "models"> & {
    id: string;
    credentialConfigured: boolean;
    credentialMasked: string;
    models: ModelRecord[]
};
export type ResolvedModel = {
    provider: ProviderRecord;
    model: ModelRecord;
    route: ModelRoute;
    baseUrl: string;
    credential: string;
    headers: Record<string, string>
};
type ProviderRow = { id: string; data: string; secret: string | null };
type ModelRow = { id: string; providerId: string; data: string };

export function createModelStore(db: Database, dataDirectory: string) {
    db.exec("CREATE TABLE IF NOT EXISTS model_providers (id TEXT PRIMARY KEY, data TEXT NOT NULL, secret TEXT); CREATE TABLE IF NOT EXISTS model_models (id TEXT PRIMARY KEY, providerId TEXT NOT NULL, data TEXT NOT NULL); CREATE INDEX IF NOT EXISTS model_provider_idx ON model_models(providerId); CREATE TABLE IF NOT EXISTS model_jobs (id TEXT PRIMARY KEY, clientRequestId TEXT UNIQUE NOT NULL, providerId TEXT NOT NULL, modelId TEXT NOT NULL, nodeId TEXT, status TEXT NOT NULL, data TEXT NOT NULL); CREATE INDEX IF NOT EXISTS model_jobs_lock ON model_jobs(providerId,status); CREATE TABLE IF NOT EXISTS project_model_defaults (projectId TEXT PRIMARY KEY, data TEXT NOT NULL);");
    let masterKey: Buffer | undefined;
    const textLocks = new Map<string, number>();

    function key() {
        if (masterKey) return masterKey;
        const env = process.env.H3_MODEL_ENCRYPTION_KEY;
        if (env) {
            const candidate = /^[a-f0-9]{64}$/i.test(env) ? Buffer.from(env, "hex") : Buffer.from(env, "base64");
            if (candidate.length !== 32) throw modelError("INVALID_ENCRYPTION_KEY", "H3_MODEL_ENCRYPTION_KEY 必须是 32 字节的 Base64 或十六进制密钥", 500);
            masterKey = candidate;
        } else {
            const directory = join(dataDirectory, "secrets");
            const file = join(directory, "model-master.key");
            mkdirSync(directory, {recursive: true, mode: 0o700});
            if (!existsSync(file)) {
                if (db.query("SELECT id FROM model_providers WHERE secret IS NOT NULL LIMIT 1").get()) throw modelError("MISSING_ENCRYPTION_KEY", "加密主密钥缺失，请恢复数据目录中的 secrets/model-master.key", 500);
                try {
                    writeFileSync(file, randomBytes(32), {flag: "wx", mode: 0o600});
                } catch (error) {
                    if (!existsSync(file)) throw error;
                }
            }
            masterKey = readFileSync(file);
            if (masterKey.length !== 32) throw modelError("INVALID_ENCRYPTION_KEY", "应用加密主密钥文件无效", 500);
        }
        return masterKey;
    }

    function encrypt(value: string) {
        if (!value) return null;
        const nonce = randomBytes(12);
        const cipher = createCipheriv("aes-256-gcm", key(), nonce);
        return JSON.stringify({
            nonce: nonce.toString("base64"), ...(() => {
                const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
                return {ciphertext: ciphertext.toString("base64"), tag: cipher.getAuthTag().toString("base64")};
            })()
        });
    }

    function decrypt(value: string | null) {
        if (!value) return "";
        try {
            const data = JSON.parse(value);
            const cipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(data.nonce, "base64"));
            cipher.setAuthTag(Buffer.from(data.tag, "base64"));
            return Buffer.concat([cipher.update(Buffer.from(data.ciphertext, "base64")), cipher.final()]).toString("utf8");
        } catch {
            throw modelError("CREDENTIAL_UNAVAILABLE", "无法解密供应商凭据，请恢复应用主密钥或重新配置凭据", 500);
        }
    }

    function models(providerId?: string): ModelRecord[] {
        const rows = (providerId ? db.query("SELECT * FROM model_models WHERE providerId=?").all(providerId) : db.query("SELECT * FROM model_models").all()) as ModelRow[];
        return rows.map(row => ({...JSON.parse(row.data), id: row.id, providerId: row.providerId}));
    }

    function provider(id: string): ProviderRecord {
        const row = db.query("SELECT * FROM model_providers WHERE id=?").get(id) as ProviderRow | null;
        if (!row) throw modelError("PROVIDER_NOT_FOUND", "供应商不存在", 404);
        const data = JSON.parse(row.data);
        const headers = {...(data.headers || {})};
        for (const name of data.sensitiveHeaderNames || []) headers[name] = "••••••";
        return {
            ...data,
            id,
            headers,
            credentialConfigured: !!row.secret,
            credentialMasked: row.secret ? "••••••（已保存）" : "",
            models: models(id)
        };
    }

    function allProviders() {
        return (db.query("SELECT id FROM model_providers ORDER BY rowid").all() as {
            id: string
        }[]).map(row => provider(row.id));
    }

    function checkLock(id: string) {
        const row = db.query("SELECT id FROM model_jobs WHERE providerId=? AND status NOT IN ('succeeded','failed','cancelled','detached') LIMIT 1").get(id);
        if (row || textLocks.get(id)) throw modelError("CONFIG_IN_USE", "该连接有未完成任务，完成或停止跟踪后才能修改配置", 409);
    }

    function addModel(providerId: string, input: unknown, id: string = randomUUID()) {
        provider(providerId);
        checkLock(providerId);
        const data = modelSchema.parse(input);
        data.routes = data.routes.map(route => route.adapterType === customImageJsonAdapter && !Object.keys(route.params).length
            ? {...route, params: structuredClone(customImageJsonDefaults)} : route);
        for (const route of data.routes) {
            if (route.adapterType !== customImageJsonAdapter) continue;
            const fields = route.params.requestFields;
            if (fields && (typeof fields !== "object" || Array.isArray(fields) || Object.values(fields).some(path => typeof path !== "string" || path.length > 200))) {
                throw modelError("INVALID_MAPPING", "自定义图片请求字段映射无效");
            }
            for (const name of ["endpoint", "probePath"] as const) {
                const path = route.params[name];
                if (path !== undefined && (typeof path !== "string" || !path.trim() || path.startsWith("/") || path.includes("..") || /[?#\\]/.test(path))) {
                    throw modelError("INVALID_PATH", name === "endpoint" ? "生成路径必须是服务地址下的相对路径" : "检测路径必须是服务地址下的相对路径");
                }
            }
        }
        if (models(providerId).some(model => model.id !== id && model.modelKey === data.modelKey)) throw modelError("MODEL_DUPLICATE", "该供应商已存在相同模型 ID");
        data.routes.forEach(route => {
            if (route.baseUrlOverride) route.baseUrlOverride = normalizeBaseUrl(route.baseUrlOverride);
        });
        const previous = models(providerId).find(model => model.id === id);
        const routes = data.routes.map(route => ({
            ...route,
            id: previous?.routes.find(item => item.taskType === route.taskType)?.id || randomUUID()
        }));
        db.query("INSERT INTO model_models(id,providerId,data) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data").run(id, providerId, JSON.stringify({
            ...data,
            routes
        }));
        return models(providerId).find(model => model.id === id)!;
    }

    function saveProvider(input: unknown, id: string = randomUUID()) {
        const parsed = providerSchema.parse(input);
        const old = db.query("SELECT * FROM model_providers WHERE id=?").get(id) as ProviderRow | null;
        if (old) {
            const oldData = providerSchema.parse(provider(id));
            const next = {...parsed};
            const previous = {...oldData};
            for (const name of ["name", "enabled", "models", "credential", "credentialAction"] as const) {
                delete (next as Record<string, unknown>)[name];
                delete previous[name];
            }
            if (JSON.stringify(next) !== JSON.stringify(previous) || parsed.credentialAction !== "keep") checkLock(id);
        }
        const {credential, credentialAction, models: initialModels, ...data} = parsed;
        data.baseUrl = normalizeBaseUrl(data.baseUrl);
        for (const [name, value] of Object.entries(data.headers)) {
            if (!/^[A-Za-z0-9-]+$/.test(name) || /^(host|content-length|authorization|cookie|connection|x-api-key)$/i.test(name) || /[\r\n]/.test(value)) throw modelError("INVALID_HEADERS", "自定义请求头包含不允许的字段或换行");
        }
        if (credentialAction === "replace" && !credential?.trim()) throw modelError("CREDENTIAL_REQUIRED", "更换密钥时请填写新 API Key");
        let oldSecret: { credential: string; sensitiveHeaders: Record<string, string> } = {
            credential: "",
            sensitiveHeaders: {}
        };
        if (old?.secret) {
            try {
                oldSecret = JSON.parse(decrypt(old.secret));
            } catch (error) {
                if (credentialAction !== "replace") throw error;
            }
        }
        const newCredential = credentialAction === "replace" ? credential!.trim() : credentialAction === "clear" ? "" : oldSecret.credential;
        const sensitiveHeaders: Record<string, string> = {};
        data.headers = restoreMaskedHeaders(data.headers, oldSecret.sensitiveHeaders);
        for (const name of Object.keys(data.headers)) if (/key|token|secret/i.test(name)) {
            const value = data.headers[name];
            if (value.trim()) sensitiveHeaders[name] = value;
            delete data.headers[name];
        }
        (data as Record<string, unknown>).sensitiveHeaderNames = Object.keys(sensitiveHeaders);
        // Masked values preserve the old secret. Removing the field from the Web JSON editor
        // explicitly removes it, so an obsolete token cannot survive invisibly.
        const secretData = {credential: newCredential, sensitiveHeaders};
        const hasSecret = !!newCredential || Object.keys(sensitiveHeaders).length > 0;
        const secret = hasSecret ? encrypt(JSON.stringify(secretData)) : null;
        db.transaction(() => {
            db.query("INSERT INTO model_providers(id,data,secret) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data,secret=excluded.secret").run(id, JSON.stringify(data), secret);
            if (initialModels) for (const model of initialModels) addModel(id, model);
        })();
        return provider(id);
    }

    function resolve(modelId: string | undefined, taskType: TaskType, projectId?: string, allowDisabled = false): ResolvedModel {
        const defaults = projectId ? JSON.parse((db.query("SELECT data FROM project_model_defaults WHERE projectId=?").get(projectId) as {
            data: string
        } | null)?.data || "{}") : {};
        const id = modelId || defaults[taskType] || getSetting(db, "defaultModel." + taskType);
        if (!id) throw modelError("MODEL_SELECTION_REQUIRED", "请先配置并选择" + ({
            text: "文本",
            image: "图片",
            video: "视频"
        })[taskType] + "模型");
        const record = (db.query("SELECT * FROM model_models WHERE id=?").get(id) || (id === "minimax-h3-local" ? db.query("SELECT * FROM model_models WHERE id='local-h3-model'").get() : null)) as ModelRow | null;
        if (!record) throw modelError("MODEL_UNAVAILABLE", "所选模型不存在，请重新选择");
        const model = {...JSON.parse(record.data), id: record.id, providerId: record.providerId} as ModelRecord;
        const connection = provider(record.providerId);
        const route = model.routes.find(route => route.taskType === taskType);
        if (!route || (!allowDisabled && (!model.enabled || !connection.enabled || !route.enabled))) throw modelError("MODEL_UNAVAILABLE", "所选模型已停用或不支持当前任务");
        if (!allowDisabled && !adapters.some(adapter => adapter.id === route.adapterType && adapter.implemented)) throw modelError("ADAPTER_NOT_IMPLEMENTED", "所选模型的执行适配器尚未实现", 409);
        const raw = db.query("SELECT * FROM model_providers WHERE id=?").get(record.providerId) as ProviderRow;
        const secret = raw.secret ? JSON.parse(decrypt(raw.secret)) : {credential: "", sensitiveHeaders: {}};
        return {
            provider: connection,
            model,
            route,
            baseUrl: route.baseUrlOverride || connection.baseUrl,
            credential: secret.credential,
            headers: {...JSON.parse(raw.data).headers, ...secret.sensitiveHeaders}
        };
    }

    function connection(providerId: string) {
        const publicRecord = provider(providerId);
        const raw = db.query("SELECT * FROM model_providers WHERE id=?").get(providerId) as ProviderRow;
        const secret = raw.secret ? JSON.parse(decrypt(raw.secret)) : {credential: "", sensitiveHeaders: {}};
        return {
            provider: publicRecord,
            credential: secret.credential as string,
            headers: {...JSON.parse(raw.data).headers, ...secret.sensitiveHeaders} as Record<string, string>
        };
    }

    function listModels(taskType?: TaskType) {
        return allProviders().flatMap(item => item.models.map(model => ({
            ...model,
            providerName: item.name,
            location: item.location,
            providerEnabled: item.enabled
        }))).filter(model => !taskType || model.routes.some(route => route.taskType === taskType && adapters.some(adapter => adapter.id === route.adapterType && adapter.implemented)));
    }

    function defaults() {
        return {
            text: getSetting(db, "defaultModel.text") || "",
            image: getSetting(db, "defaultModel.image") || "",
            video: getSetting(db, "defaultModel.video") || "",
            textMode: getSetting(db, "defaultTextMode") || (getSetting(db, "defaultModel.text") ? "model" : "rules")
        };
    }

    function saveDefaults(input: Record<string, unknown>, projectId?: string) {
        const data: Record<string, string> = projectId ? JSON.parse((db.query("SELECT data FROM project_model_defaults WHERE projectId=?").get(projectId) as {
            data: string
        } | null)?.data || "{}") : defaults();
        for (const taskType of ["text", "image", "video"] as TaskType[]) if (input[taskType] !== undefined) {
            const id = String(input[taskType]);
            if (id) resolve(id, taskType);
            data[taskType] = id;
        }
        if (input.textMode !== undefined) data.textMode = z.enum(["model", "rules"]).parse(input.textMode);
        if (projectId) db.query("INSERT INTO project_model_defaults VALUES(?,?) ON CONFLICT(projectId) DO UPDATE SET data=excluded.data").run(projectId, JSON.stringify(data));
        else for (const [name, value] of Object.entries(data)) setSetting(db, name === "textMode" ? "defaultTextMode" : "defaultModel." + name, value);
        return data;
    }

    function createJob(input: {
        clientRequestId: string;
        providerId: string;
        modelId: string;
        nodeId?: string;
        data?: Record<string, unknown>
    }) {
        const existing = db.query("SELECT * FROM model_jobs WHERE clientRequestId=?").get(input.clientRequestId) as {
            id: string;
            data: string;
            status: string
        } | null;
        if (existing) {
            const data = JSON.parse(existing.data);
            if (data.requestFingerprint !== input.data?.requestFingerprint) throw modelError("IDEMPOTENCY_CONFLICT", "同一请求标识不能提交不同的生成参数", 409);
            return {...findJob(existing.id)!, reused: true};
        }
        const id = randomUUID();
        const now = Date.now();
        const data = {...(input.data || {}), createdAt: now, runStartedAt: now, elapsedMs: 0};
        db.query("INSERT INTO model_jobs(id,clientRequestId,providerId,modelId,nodeId,status,data) VALUES(?,?,?,?,?,?,?)").run(id, input.clientRequestId, input.providerId, input.modelId, input.nodeId || null, "submitting", JSON.stringify(data));
        return {...findJob(id)!, reused: false};
    }

    function updateJob(id: string, status: string, data: Record<string, unknown> = {}) {
        const row = db.query("SELECT status,data FROM model_jobs WHERE id=?").get(id) as {
            status: string;
            data: string
        } | null;
        if (!row) throw modelError("JOB_NOT_FOUND", "任务不存在", 404);
        const previous = JSON.parse(row.data);
        const now = Date.now();
        const settled = new Set(["succeeded", "failed", "cancelled", "detached", "submission_unknown"]);
        const wasRunning = !settled.has(row.status) && Number.isFinite(previous.runStartedAt ?? previous.createdAt);
        const isRunning = !settled.has(status);
        const next = {...previous, ...data, updatedAt: now};
        if (wasRunning && !isRunning) {
            next.elapsedMs = Math.max(0, Number(previous.elapsedMs) || 0) + Math.max(0, now - (previous.runStartedAt ?? previous.createdAt));
            next.runStartedAt = undefined;
            next.finishedAt = now;
        } else if (!wasRunning && isRunning) {
            next.elapsedMs = Math.max(0, Number(previous.elapsedMs) || 0);
            next.runStartedAt = now;
            next.finishedAt = undefined;
        } else if (!isRunning) {
            // Repeated terminal updates can add result metadata, but cannot reset timing.
            next.elapsedMs = Math.max(0, Number(previous.elapsedMs) || 0);
            next.runStartedAt = undefined;
            next.finishedAt = previous.finishedAt;
        }
        db.query("UPDATE model_jobs SET status=?,data=? WHERE id=?").run(status, JSON.stringify(next), id);
        return findJob(id)!;
    }

    function findJob(id: string) {
        const row = db.query("SELECT * FROM model_jobs WHERE id=?").get(id) as {
            id: string;
            clientRequestId: string;
            providerId: string;
            modelId: string;
            nodeId?: string;
            status: string;
            data: string
        } | null;
        return row ? {
            id: row.id,
            clientRequestId: row.clientRequestId,
            providerId: row.providerId,
            modelId: row.modelId,
            nodeId: row.nodeId || undefined,
            status: row.status, ...JSON.parse(row.data)
        } : undefined;
    }

    if (!getSetting(db, "modelProvidersMigrationV1")) db.transaction(() => {
        // Only migrate an existing workspace. A new installation has no model service
        // until its owner connects one; loopback addresses are discovery hints only.
        const hasProjects = db.query("SELECT name FROM sqlite_master WHERE type='table' AND name='projects'").get()
            && db.query("SELECT id FROM projects LIMIT 1").get();
        const legacyWorkspace = hasProjects || getSetting(db, "h3BaseUrl") || getSetting(db, "defaultModel.video") || getSetting(db, "defaultModel.text");
        if (legacyWorkspace) {
            if (!db.query("SELECT id FROM model_providers WHERE id='local-h3-provider'").get()) saveProvider({
                name: "本地 H3 / ComfyUI",
                providerType: "comfyui",
                location: "local",
                authType: "none",
                baseUrl: getSetting(db, "h3BaseUrl") || process.env.H3_BASE_URL || "http://127.0.0.1:8188"
            }, "local-h3-provider");
            if (!db.query("SELECT id FROM model_models WHERE id='local-h3-model'").get()) addModel("local-h3-provider", {
                displayName: "MiniMax H3（本地）",
                modelKey: "minimax-h3-local",
                routes: [{
                    taskType: "video",
                    adapterType: "comfyui-h3-video",
                    params: {durations: [5, 10, 15], fps: 24, firstFrame: true}
                }]
            }, "local-h3-model");
            if (!db.query("SELECT id FROM model_providers WHERE id='local-qwen-provider'").get()) saveProvider({
                name: "本地 Qwen 分镜服务",
                providerType: "qwen",
                location: "local",
                authType: "none",
                baseUrl: process.env.H3_STORYBOARD_URL || "http://127.0.0.1:8399"
            }, "local-qwen-provider");
            if (!db.query("SELECT id FROM model_models WHERE id='local-qwen-model'").get()) addModel("local-qwen-provider", {
                displayName: "本地 Qwen",
                modelKey: "qwen-storyboard",
                routes: [{taskType: "text", adapterType: "local-qwen-storyboard"}]
            }, "local-qwen-model");
            if (!getSetting(db, "defaultModel.text")) setSetting(db, "defaultModel.text", "local-qwen-model");
            if (!getSetting(db, "defaultModel.video")) setSetting(db, "defaultModel.video", "local-h3-model");
        }
        setSetting(db, "modelProvidersMigrationV1", "1");
    })();
    return {
        db,
        provider,
        providers: allProviders,
        models: listModels,
        addModel,
        saveProvider,
        resolve,
        connection,
        defaults,
        saveDefaults,
        checkLock,
        createJob,
        updateJob,
        findJob,
        canvasJobIds(projectId: string, canvasId: string, nodeId: string) {
            const rows = db.query("SELECT id FROM model_jobs WHERE nodeId=? AND json_extract(data,'$.projectId')=? AND json_extract(data,'$.canvasId')=? ORDER BY rowid DESC")
                .all(nodeId, projectId, canvasId) as {id: string}[];
            return rows.map(row => row.id);
        },
        hasActiveTasks: () => [...textLocks.values()].some(count => count > 0)
            || !!db.query("SELECT id FROM model_jobs WHERE status NOT IN ('succeeded','failed','cancelled','detached') LIMIT 1").get(),
        lockText: (providerId: string) => {
            textLocks.set(providerId, (textLocks.get(providerId) || 0) + 1);
            return () => textLocks.set(providerId, Math.max(0, (textLocks.get(providerId) || 1) - 1));
        },
        deleteProvider: (id: string) => {
            checkLock(id);
            if (models(id).length || db.query("SELECT id FROM model_jobs WHERE providerId=? LIMIT 1").get(id)) throw modelError("CONFIG_REFERENCED", "供应商仍关联模型或任务，请先停用", 409);
            db.query("DELETE FROM model_providers WHERE id=?").run(id);
        },
        deleteModel: (id: string) => {
            const model = models().find(m => m.id === id);
            if (!model) throw modelError("MODEL_UNAVAILABLE", "模型不存在", 404);
            checkLock(model.providerId);
            if (db.query("SELECT id FROM model_jobs WHERE modelId=? LIMIT 1").get(id) || Object.values(defaults()).includes(id)) throw modelError("CONFIG_REFERENCED", "模型仍被默认值或任务引用，请先停用", 409);
            db.query("DELETE FROM model_models WHERE id=?").run(id);
        },
    };
}

export type ModelStore = ReturnType<typeof createModelStore>;

