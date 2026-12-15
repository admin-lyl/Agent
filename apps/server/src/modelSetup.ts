import { randomUUID } from "node:crypto";
import type { Express, RequestHandler } from "express";
import { z } from "zod";
import { getSetting, setSetting } from "./workspace";
import { draftConnection, probeConnection } from "./modelConnections";
import { connectionPresets } from "./modelPresets";
import { modelError, normalizeBaseUrl, type ModelStore } from "./modelStore";

const setupSchema = z.object({
  requestId: z.string().uuid(), presetId: z.string(), taskType: z.enum(["text", "image", "video"]),
  baseUrl: z.string().min(1).max(2048), credential: z.string().max(8192).optional(),
  authType: z.enum(["none", "bearer", "anthropic-api-key"]).optional(),
  modelKey: z.string().trim().min(1).max(200), displayName: z.string().trim().min(1).max(200).optional(),
  setDefault: z.boolean().default(true),
});

export function installModelSetup(app: Express, store: ModelStore, tracked: <P extends Record<string, string>>(handler: RequestHandler<P>) => RequestHandler<P>) {
  const send = (res: any, data: unknown) => res.json({ code: 200, data, message: "成功" });
  app.get("/api/settings/setup", (_req, res) => send(res, {
    completed: !!getSetting(store.db, "modelSetupV1") || store.providers().length > 0,
    presets: connectionPresets,
  }));
  app.post("/api/settings/setup/complete", (_req, res) => {
    setSetting(store.db, "modelSetupV1", "1");
    send(res, { completed: true });
  });
  app.post("/api/settings/setup/discover", tracked(async (_req, res, next) => {
    try {
      const candidates = connectionPresets.filter(preset => preset.location === "local");
      const results = await Promise.all(candidates.map(async preset => {
        const saved = store.providers().find(provider => provider.location === "local" && provider.models.some(model => model.routes.some(route => route.adapterType === preset.capabilities[0]!.adapterType)));
        const body = { ...(saved ? { providerId: saved.id } : {}), draft: saved || preset, adapterType: preset.capabilities[0]!.adapterType, modelKey: preset.capabilities[0]!.modelKey };
        try {
          const check = await probeConnection(draftConnection(store, body), 4000);
          return { presetId: preset.id, baseUrl: saved?.baseUrl || preset.baseUrl, ...check };
        } catch (error) {
          return { presetId: preset.id, baseUrl: saved?.baseUrl || preset.baseUrl, endpoint: "failed", model: "unknown", message: error instanceof Error ? error.message : "无法连接服务" };
        }
      }));
      send(res, results);
    } catch (error) { next(error); }
  }));
  app.post("/api/settings/setup/connection", tracked(async (req, res, next) => {
    try {
      const input = setupSchema.parse(req.body);
      const preset = connectionPresets.find(item => item.id === input.presetId);
      const capability = preset?.capabilities.find(item => item.taskType === input.taskType);
      if (!preset || !capability) throw modelError("ADAPTER_UNSUPPORTED", "该供应商尚未支持所选能力");
      const baseUrl = normalizeBaseUrl(input.baseUrl);
      const authType = input.authType || preset.authType;
      if (preset.authType !== "none" && authType === "none" && preset.id !== "openai-compatible") throw modelError("CREDENTIAL_REQUIRED", "该供应商需要 API Key");
      if (authType !== "none" && !input.credential?.trim()) throw modelError("CREDENTIAL_REQUIRED", "请填写 API Key");
      const location = preset.id === "openai-compatible" && ["127.0.0.1", "localhost", "[::1]"].includes(new URL(baseUrl).hostname) ? "local" : preset.location;
      const providerInput = { name: preset.name, providerType: preset.providerType, location, baseUrl, authType,
        credentialAction: input.credential?.trim() ? "replace" : "clear", credential: input.credential, headers: {}, timeoutMs: 120000, enabled: true };
      // Local connections must identify a supported service; inspection never starts a generation.
      if (preset.location === "local") {
        const check = await probeConnection(draftConnection(store, { draft: providerInput, adapterType: capability.adapterType, modelKey: input.modelKey }));
        if (check.endpoint !== "passed" || check.ready === false) throw modelError("MODEL_NOT_READY", check.message);
      }
      const result = store.db.transaction(() => {
        // Retrying a lost save response cannot create duplicate providers/models.
        const providerId = `setup-${input.requestId}`;
        const existing = store.providers().find(provider => provider.id === providerId);
        if (existing && (existing.baseUrl !== baseUrl || existing.providerType !== preset.providerType)) throw modelError("IDEMPOTENCY_CONFLICT", "此配置已保存，请重新打开引导后添加另一连接", 409);
        const provider = store.saveProvider(providerInput, providerId);
        const oldModel = provider.models.find(model => model.modelKey === input.modelKey);
        const route = { taskType: input.taskType, adapterType: capability.adapterType, enabled: true,
          params: capability.adapterType === "comfyui-checkpoint-image" ? { checkpoint: input.modelKey }
            : capability.adapterType === "comfyui-h3-video" ? { durations: [5, 10, 15], fps: 24, firstFrame: true } : {} };
        const model = store.addModel(providerId, { displayName: input.displayName || (capability.modelKey ? capability.modelHint : input.modelKey), modelKey: input.modelKey,
          routes: [...(oldModel?.routes.filter(item => item.taskType !== input.taskType) || []), route] }, oldModel?.id || randomUUID());
        if (input.setDefault) store.saveDefaults({ [input.taskType]: model.id, ...(input.taskType === "text" ? { textMode: "model" } : {}) });
        setSetting(store.db, "modelSetupV1", "1");
        return { provider: store.provider(providerId), model, defaults: store.defaults() };
      })();
      send(res, result);
    } catch (error) { next(error); }
  }));
}
