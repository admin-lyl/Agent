import type {
    ConnectionPreset,
    ModelAdapterInfo,
    ModelConnectionCheck,
    ModelProvider,
    ModelRoute,
    ModelTaskType
} from "../api/workspace";

export type LocalServiceGroup = { baseUrl: string; name: string; providers: ModelProvider[] };
export type LocalServiceConnectionCheck = ModelConnectionCheck & { partial?: boolean };

export function groupLocalServices(providers: ModelProvider[]): LocalServiceGroup[] {
    const groups = new Map<string, LocalServiceGroup>();
    for (const provider of providers) {
        let baseUrl = provider.baseUrl.trim().replace(/\/+$/, "");
        try {
            baseUrl = new URL(baseUrl).toString().replace(/\/+$/, "");
        } catch { /* Keep older invalid addresses visible for repair. */
        }
        let group = groups.get(baseUrl);
        if (!group) {
            group = {baseUrl, name: provider.name, providers: []};
            groups.set(baseUrl, group);
        }
        group.providers.push(provider);
    }
    // Group only the presentation. Original connection/model IDs and credentials stay separate.
    return [...groups.values()];
}

export function configuredServiceModelCount(providers: ModelProvider[]) {
    return new Set(providers.flatMap(provider => provider.models.map(model => model.modelKey))).size;
}

export function localServiceFailure(reason: unknown, provider: ModelProvider): LocalServiceConnectionCheck {
    const error = reason as { status?: number; errorCode?: string } | null;
    const failedAuth = error?.errorCode === "AUTH_FAILED" || error?.status === 401 || (error?.status === 403 && !error.errorCode);
    const message = failedAuth
        ? error?.status === 403
            ? "服务已响应，但拒绝此连接的访问（HTTP 403）。请在对应模型设置中检查访问密钥及权限。"
            : !provider.credentialConfigured
                ? "服务已响应，但此连接未配置访问密钥（HTTP 401）。请在对应模型设置中补充密钥后重试。"
                : "服务已响应，但此连接的认证未通过。请在对应模型设置中检查访问密钥是否有效。"
        : reason instanceof Error ? reason.message : "连接检测失败，请重试";
    return {endpoint: "failed", authentication: failedAuth ? "failed" : "unknown", message, checkedAt: Date.now()};
}

export type LocalServiceSource = {
    key: string;
    taskType: ModelTaskType;
    adapterType: string;
    label: string;
    baseUrlOverride?: string;
    fixedModelKey?: string;
    fixedModelName?: string;
    probeModelKey?: string;
};

export function localServiceSources(provider: ModelProvider, presets: ConnectionPreset[], adapters: ModelAdapterInfo[]): LocalServiceSource[] {
    const sources = new Map<string, LocalServiceSource>();
    const add = (route: Pick<ModelRoute, "adapterType" | "taskType" | "baseUrlOverride">, modelKey?: string) => {
        const adapter = adapters.find(item => item.id === route.adapterType && item.implemented && item.taskType === route.taskType);
        if (!adapter) return;
        const key = `${route.adapterType}:${route.baseUrlOverride || ""}`;
        if (sources.has(key)) return;
        const fixed = presets.flatMap(item => item.capabilities).find(item => item.adapterType === route.adapterType && item.modelKey);
        sources.set(key, {
            key,
            taskType: route.taskType,
            adapterType: route.adapterType,
            label: adapter.label,
            baseUrlOverride: route.baseUrlOverride,
            fixedModelKey: fixed?.modelKey,
            fixedModelName: fixed?.modelHint,
            probeModelKey: modelKey
        });
    };
    for (const model of [...provider.models].sort((a, b) => Number(b.enabled) - Number(a.enabled))) {
        for (const route of model.routes) add(route, model.modelKey);
    }
    // Known runtimes can offer another capability on the same saved connection.
    for (const preset of presets.filter(item => item.location === "local" && item.providerType === provider.providerType)) {
        for (const capability of preset.capabilities) {
            if (![...sources.values()].some(source => source.adapterType === capability.adapterType)) add(capability);
        }
    }
    return [...sources.values()];
}

export function enabledServiceModelCount(provider: ModelProvider, adapters: ModelAdapterInfo[]) {
    if (!provider.enabled) return 0;
    return provider.models.filter(model => model.enabled && model.routes.some(route => route.enabled
        && adapters.some(adapter => adapter.id === route.adapterType && adapter.taskType === route.taskType && adapter.implemented))).length;
}

export function catalogModelInput(provider: ModelProvider, source: LocalServiceSource, item: {
    modelKey: string;
    displayName: string
}) {
    const existing = provider.models.find(model => model.modelKey === item.modelKey);
    // A model may already serve another purpose. Preserve that record and its routes.
    if (existing?.routes.some(route => route.taskType === source.taskType)) return undefined;
    const route: ModelRoute = {
        taskType: source.taskType, adapterType: source.adapterType, enabled: true,
        ...(source.baseUrlOverride ? {baseUrlOverride: source.baseUrlOverride} : {}),
        params: source.adapterType === "comfyui-checkpoint-image" ? {checkpoint: item.modelKey}
            : source.adapterType === "comfyui-h3-video" ? {durations: [5, 10, 15], fps: 24, firstFrame: true} : {}
    };
    return {
        id: existing?.id, input: {
            displayName: existing?.displayName || item.displayName, modelKey: item.modelKey,
            enabled: existing?.enabled ?? true, routes: [...(existing?.routes || []), route],
        }
    };
}
