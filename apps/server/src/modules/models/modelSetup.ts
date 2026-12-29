import {randomUUID} from "node:crypto";
import type {Express, RequestHandler} from "express";
import {z} from "zod";
import {getSetting, setSetting} from "../project/workspace";
import {draftConnection, probeConnection} from "./modelConnections";
import {connectionPresets, type ConnectionPreset} from "./modelPresets";
import {
    customImageJsonAdapter,
    customImageJsonDefaults,
    modelError,
    normalizeBaseUrl,
    type ModelRecord,
    type ModelStore,
    type ProviderRecord
} from "./modelStore";

const setupSchema = z.object({
    requestId: z.string().uuid(), presetId: z.string(), taskType: z.enum(["text", "image", "video"]),
    baseUrl: z.string().min(1).max(2048), credential: z.string().max(8192).optional(),
    authType: z.enum(["none", "bearer", "anthropic-api-key"]).optional(),
    modelKey: z.string().trim().min(1).max(200), displayName: z.string().trim().min(1).max(200).optional(),
    setDefault: z.boolean().default(true),
});

function compatibleProvider(provider: ProviderRecord, preset: ConnectionPreset, adapterType: string) {
    return provider.providerType === preset.providerType || (preset.location === "local" && adapterType !== "openai-chat"
        && provider.providerType === "custom" && provider.models.some(model => model.routes.some(route => route.adapterType === adapterType)));
}

function sameAuthentication(store: ModelStore, provider: ProviderRecord, authType: string, credential: string) {
    if (provider.authType !== authType) return false;
    try {
        return store.connection(provider.id).credential === credential;
    } catch (error) {
        // An unreadable old secret must not prevent saving a separate, valid connection.
        if ((error as { errorCode?: string }).errorCode === "CREDENTIAL_UNAVAILABLE") return false;
        throw error;
    }
}

export function installModelSetup(app: Express, store: ModelStore, tracked: <P extends Record<string, string>>(handler: RequestHandler<P>) => RequestHandler<P>) {
    const send = (res: any, data: unknown) => res.json({code: 200, data, message: "成功"});
    // A request may reuse an older provider ID. Keep its binding across retries/restarts,
    // without persisting credentials (or a credential hash) in the request record.
    store.db.exec("CREATE TABLE IF NOT EXISTS model_setup_requests (requestId TEXT PRIMARY KEY, providerId TEXT NOT NULL, modelId TEXT NOT NULL, input TEXT NOT NULL)");
    app.get("/api/settings/setup", (_req, res) => send(res, {
        completed: !!getSetting(store.db, "modelSetupV1") || store.providers().length > 0,
        presets: connectionPresets,
    }));
    app.post("/api/settings/setup/complete", (_req, res) => {
        setSetting(store.db, "modelSetupV1", "1");
        send(res, {completed: true});
    });
    app.post("/api/settings/setup/discover", tracked(async (req, res, next) => {
        try {
            const {taskType} = z.object({taskType: z.enum(["text", "image", "video"]).optional()}).strict().parse(req.body ?? {});
            const candidates = connectionPresets.filter(preset => preset.location === "local" && (!taskType || preset.capabilities.some(capability => capability.taskType === taskType)));
            const results = await Promise.all(candidates.map(async preset => {
                const adapterType = preset.capabilities[0]!.adapterType;
                // Ollama and LM Studio share an adapter, but must keep separate addresses.
                // Existing ComfyUI/Qwen connections may use a custom provider label.
                const saved = store.providers().filter(provider => provider.location === "local" && (adapterType !== "openai-chat" || provider.providerType === preset.providerType) && provider.models.some(model => model.routes.some(route => route.adapterType === adapterType)))
                    .sort((a, b) => Number(b.enabled) - Number(a.enabled) || Number(b.credentialConfigured) - Number(a.credentialConfigured));
                let best: {
                    presetId: string;
                    baseUrl: string;
                    endpoint: string;
                    model: string;
                    message: string;
                    ready?: boolean
                } | undefined;
                for (const provider of saved.length ? saved : [undefined]) {
                    const body = {
                        ...(provider ? {providerId: provider.id} : {}),
                        draft: provider || preset,
                        adapterType,
                        modelKey: preset.capabilities[0]!.modelKey
                    };
                    let result;
                    try {
                        const check = await probeConnection(draftConnection(store, body), 4000);
                        result = {presetId: preset.id, baseUrl: provider?.baseUrl || preset.baseUrl, ...check};
                    } catch (error) {
                        result = {
                            presetId: preset.id,
                            baseUrl: provider?.baseUrl || preset.baseUrl,
                            endpoint: "failed",
                            model: "unknown",
                            message: error instanceof Error ? error.message : "无法连接服务"
                        };
                    }
                    if (result.endpoint === "passed" && result.ready !== false) return result;
                    if (!best || (best.endpoint !== "passed" && result.endpoint === "passed")) best = result;
                }
                return best!;
            }));
            send(res, results);
        } catch (error) {
            next(error);
        }
    }));
    app.post("/api/settings/setup/connection", tracked(async (req, res, next) => {
        try {
            const input = setupSchema.parse(req.body);
            const preset = connectionPresets.find(item => item.id === input.presetId);
            const capability = preset?.capabilities.find(item => item.taskType === input.taskType);
            if (!preset || !capability) throw modelError("ADAPTER_UNSUPPORTED", "该供应商尚未支持所选能力");
            const baseUrl = normalizeBaseUrl(input.baseUrl);
            const authType = input.authType || preset.authType;
            const credential = input.credential?.trim() || "";
            if (preset.authType !== "none" && authType === "none" && preset.id !== "openai-compatible") throw modelError("CREDENTIAL_REQUIRED", "该供应商需要 API Key");
            if (authType !== "none" && !credential) throw modelError("CREDENTIAL_REQUIRED", "请填写 API Key");
            const location = preset.id === "openai-compatible" && ["127.0.0.1", "localhost", "[::1]"].includes(new URL(baseUrl).hostname) ? "local" : preset.location;
            const providerInput = {
                name: preset.name, providerType: preset.providerType, location, baseUrl, authType,
                credentialAction: credential ? "replace" : "clear", credential, headers: {},
                timeoutMs: preset.id === "custom-image-json" ? 3600000 : 120000, enabled: true
            };
            const requestData = JSON.stringify({
                presetId: preset.id, taskType: input.taskType, baseUrl, authType,
                modelKey: input.modelKey, displayName: input.displayName || "", setDefault: input.setDefault
            });
            const sameConnection = (provider: ProviderRecord) => provider.baseUrl === baseUrl && provider.location === location
                && compatibleProvider(provider, preset, capability.adapterType)
                // Additional headers can select another account or project.
                && !Object.keys(provider.headers).length && sameAuthentication(store, provider, authType, credential);
            const conflict = () => modelError("IDEMPOTENCY_CONFLICT", "此配置已保存或已被修改，请重新打开快速接入后再保存", 409);
            const compatibleRoute = (model: ModelRecord | undefined) => {
                const route = model?.routes.find(item => item.taskType === input.taskType);
                return !route || (route.adapterType === capability.adapterType && (!route.baseUrlOverride || route.baseUrlOverride === baseUrl));
            };
            const replay = () => {
                const previous = store.db.query("SELECT * FROM model_setup_requests WHERE requestId=?").get(input.requestId) as {
                    providerId: string;
                    modelId: string;
                    input: string
                } | null;
                if (!previous) return;
                const provider = store.providers().find(item => item.id === previous.providerId);
                const model = provider?.models.find(item => item.id === previous.modelId);
                if (previous.input !== requestData || !provider || !model || !sameConnection(provider)
                    || model.modelKey !== input.modelKey || !model.routes.some(route => route.taskType === input.taskType) || !compatibleRoute(model)) throw conflict();
                return {provider, model, defaults: store.defaults(), reusedProvider: true, reusedModel: true};
            };
            const previous = replay();
            if (previous) {
                send(res, previous);
                return;
            }
            // Local connections must identify a supported service; inspection never starts a generation.
            if (preset.location === "local") {
                const check = await probeConnection(draftConnection(store, {
                    draft: providerInput,
                    adapterType: capability.adapterType,
                    modelKey: input.modelKey
                }));
                if (check.endpoint !== "passed" || check.ready === false) throw modelError("MODEL_NOT_READY", check.message);
            }
            const result = store.db.transaction(() => {
                // Recheck after the asynchronous probe: concurrent saves must reuse one record.
                const repeated = replay();
                if (repeated) return repeated;
                const providers = store.providers();
                const requested = providers.find(provider => provider.id === `setup-${input.requestId}`);
                if (requested && (!sameConnection(requested) || !compatibleRoute(requested.models.find(model => model.modelKey === input.modelKey)))) throw conflict();
                const candidates = providers.filter(provider => sameConnection(provider)
                    && compatibleRoute(provider.models.find(model => model.modelKey === input.modelKey)));
                const defaultId = store.defaults()[input.taskType];
                const priority = (provider: ProviderRecord) => {
                    const model = provider.models.find(item => item.modelKey === input.modelKey);
                    return Number(model?.id === defaultId) * 100 + Number(!!model?.routes.some(route => route.taskType === input.taskType)) * 20
                        + Number(provider.enabled) * 4 + Number(!!model?.enabled) * 2 + Number(!!model);
                };
                candidates.sort((a, b) => priority(b) - priority(a));
                const existing = requested || candidates[0];
                const provider = existing || store.saveProvider(providerInput, `setup-${input.requestId}`);
                const providerId = provider.id;
                const oldModel = provider.models.find(model => model.modelKey === input.modelKey);
                const oldRoute = oldModel?.routes.find(route => route.taskType === input.taskType);
                const route = {
                    taskType: input.taskType, adapterType: capability.adapterType, enabled: true,
                    params: capability.adapterType === "comfyui-checkpoint-image" ? {checkpoint: input.modelKey}
                        : capability.adapterType === "comfyui-h3-video" ? {
                                durations: [5, 10, 15],
                                fps: 24,
                                firstFrame: true
                            }
                            : capability.adapterType === customImageJsonAdapter ? structuredClone(customImageJsonDefaults) : {}
                };
                // Reusing a configured route is read-only, including while a job is running.
                // Adding a capability still goes through the store's configuration lock.
                const model = oldModel && oldRoute ? oldModel : store.addModel(providerId, {
                    displayName: oldModel?.displayName || input.displayName || (capability.modelKey ? capability.modelHint : input.modelKey),
                    modelKey: input.modelKey,
                    enabled: oldModel?.enabled ?? true,
                    routes: [...(oldModel?.routes || []), route]
                }, oldModel?.id || randomUUID());
                if (input.setDefault) store.saveDefaults({[input.taskType]: model.id, ...(input.taskType === "text" ? {textMode: "model"} : {})});
                store.db.query("INSERT INTO model_setup_requests(requestId,providerId,modelId,input) VALUES(?,?,?,?)").run(input.requestId, providerId, model.id, requestData);
                setSetting(store.db, "modelSetupV1", "1");
                return {
                    provider: store.provider(providerId),
                    model,
                    defaults: store.defaults(),
                    reusedProvider: !!existing,
                    reusedModel: !!oldRoute
                };
            })();
            send(res, result);
        } catch (error) {
            next(error);
        }
    }));
}
