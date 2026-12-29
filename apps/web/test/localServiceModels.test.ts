import {expect, test} from "bun:test";
import {connectionPresets} from "../../server/src/modules/models/modelPresets";
import {
    catalogModelInput,
    configuredServiceModelCount,
    enabledServiceModelCount,
    groupLocalServices,
    localServiceFailure,
    localServiceSources,
    type LocalServiceSource
} from "../src/lib/localServiceModels";
import type {ModelAdapterInfo, ModelProvider} from "../src/api/workspace";

const adapters: ModelAdapterInfo[] = [
    {id: "openai-chat", label: "Chat", taskType: "text", implemented: true},
    {id: "comfyui-checkpoint-image", label: "Checkpoint", taskType: "image", implemented: true},
    {id: "comfyui-h3-video", label: "H3", taskType: "video", implemented: true},
];
const base: ModelProvider = {
    id: "local-test",
    name: "My service",
    providerType: "comfyui",
    location: "local",
    baseUrl: "http://127.0.0.1:8188",
    authType: "none",
    headers: {},
    timeoutMs: 120000,
    enabled: true,
    credentialConfigured: false,
    credentialMasked: "",
    models: []
};
const text: LocalServiceSource = {key: "openai-chat:", adapterType: "openai-chat", taskType: "text", label: "Chat"};

test("ComfyUI offers its supported image and fixed H3 capabilities without treating checkpoints as video models", () => {
    const sources = localServiceSources(base, connectionPresets, adapters);
    expect(sources.find(source => source.taskType === "image")?.fixedModelKey).toBeUndefined();
    expect(sources.find(source => source.taskType === "video")?.fixedModelKey).toBe("minimax-h3-local");
    expect(localServiceSources({...base, providerType: "unknown"}, connectionPresets, adapters)).toEqual([]);
});

test("adding another purpose preserves the saved model identity, custom name, disabled state and previous routes", () => {
    const provider: ModelProvider = {
        ...base, models: [{
            id: "keep-model-id",
            providerId: base.id,
            modelKey: "shared",
            displayName: "Custom display name",
            enabled: false,
            routes: [{
                id: "keep-route-id",
                taskType: "image",
                adapterType: "comfyui-checkpoint-image",
                params: {checkpoint: "existing.safetensors"},
                enabled: false
            }]
        }]
    };
    const change = catalogModelInput(provider, text, {modelKey: "shared", displayName: "Catalog display name"})!;
    expect(change.id).toBe("keep-model-id");
    expect(change.input).toMatchObject({displayName: "Custom display name", enabled: false});
    expect(change.input.routes[0]).toEqual(provider.models[0]!.routes[0]);
    expect(change.input.routes[1]).toMatchObject({taskType: "text", enabled: true});
    expect(provider.models[0]!.routes).toHaveLength(1);
    expect(catalogModelInput({
        ...provider,
        models: [{...provider.models[0]!, routes: change.input.routes}]
    }, text, {modelKey: "shared", displayName: "Again"})).toBeUndefined();
});

test("checkpoint imports preserve the chosen endpoint and map the checkpoint parameter", () => {
    const source: LocalServiceSource = {
        key: "image",
        taskType: "image",
        adapterType: "comfyui-checkpoint-image",
        label: "Images",
        baseUrlOverride: "http://127.0.0.1:8189"
    };
    const change = catalogModelInput(base, source, {modelKey: "picture.safetensors", displayName: "Picture"})!;
    expect(change.input.routes[0]).toMatchObject({
        baseUrlOverride: source.baseUrlOverride,
        params: {checkpoint: "picture.safetensors"}
    });
    const provider = {...base, models: [{id: "image", providerId: base.id, ...change.input}]};
    expect(localServiceSources(provider, connectionPresets, adapters).filter(item => item.adapterType === source.adapterType)).toMatchObject([{baseUrlOverride: source.baseUrlOverride}]);
});

test("service model counts exclude disabled providers, models, routes and unsupported adapters", () => {
    const model = catalogModelInput(base, text, {modelKey: "text", displayName: "Text"})!.input;
    const provider: ModelProvider = {
        ...base, models: [
            {id: "ready", providerId: base.id, ...model},
            {id: "disabled", providerId: base.id, ...model, enabled: false},
            {id: "route-off", providerId: base.id, ...model, routes: [{...model.routes[0]!, enabled: false}]},
            {
                id: "unsupported",
                providerId: base.id, ...model,
                routes: [{...model.routes[0]!, adapterType: "not-implemented"}]
            },
        ]
    };
    expect(enabledServiceModelCount(provider, adapters)).toBe(1);
    expect(enabledServiceModelCount({...provider, enabled: false}, adapters)).toBe(0);
});

test("three saved Qwen connections form one service card and one configured model without losing record identities", () => {
    const providers: ModelProvider[] = ["old", "saved-one", "saved-two"].map((id, index) => ({
        ...base,
        id,
        baseUrl: index === 0 ? "http://localhost:8399/" : "http://LOCALHOST:8399",
        authType: index === 0 ? "none" : "bearer",
        credentialConfigured: index > 0,
        enabled: index !== 0,
        models: [{
            id: `model-${id}`, providerId: id, displayName: "Qwen", modelKey: "qwen-storyboard", enabled: true,
            routes: [{
                id: `route-${id}`,
                taskType: "text",
                adapterType: "local-qwen-storyboard",
                enabled: true,
                params: {}
            }]
        }]
    }));
    const before = structuredClone(providers);
    const groups = groupLocalServices(providers);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.baseUrl).toBe("http://localhost:8399");
    expect(groups[0]!.providers).toEqual(providers);
    expect(configuredServiceModelCount(groups[0]!.providers)).toBe(1);
    expect(providers).toEqual(before);
    const distinct = groupLocalServices([...providers, {...base, baseUrl: "http://localhost:8399/v1"}, {
        ...base,
        baseUrl: "http://localhost:8400"
    }]);
    expect(distinct).toHaveLength(3);
});

test("authentication failures explain missing keys, invalid keys and denied permissions without raw provider responses", () => {
    const missing = localServiceFailure(Object.assign(new Error('HTTP 401 {"error":"raw response"}'), {
        status: 401,
        errorCode: "AUTH_FAILED"
    }), base);
    expect(missing).toMatchObject({endpoint: "failed", authentication: "failed"});
    expect(missing.message).toContain("未配置访问密钥");
    expect(missing.message).not.toContain("raw response");
    const invalid = localServiceFailure(Object.assign(new Error("denied"), {
        status: 401,
        errorCode: "AUTH_FAILED"
    }), {...base, authType: "bearer", credentialConfigured: true});
    expect(invalid.message).toContain("是否有效");
    const forbidden = localServiceFailure(Object.assign(new Error("denied"), {
        status: 403,
        errorCode: "AUTH_FAILED"
    }), base);
    expect(forbidden.message).toContain("权限");
    expect(forbidden.message).not.toContain("HTTP 401");
    const offline = localServiceFailure(Object.assign(new Error("连接被重置"), {
        status: 502,
        errorCode: "CONNECTION_FAILED"
    }), base);
    expect(offline).toMatchObject({authentication: "unknown", message: "连接被重置"});
    const denied = localServiceFailure(Object.assign(new Error("本机访问受限"), {
        status: 403,
        errorCode: "LOCAL_MODEL_ACCESS_DENIED"
    }), base);
    expect(denied).toMatchObject({authentication: "unknown", message: "本机访问受限"});
});
