import express, {type Express} from "express";
import type {Database} from "bun:sqlite";
import {z} from "zod";
import {optimizationOptionsSchema, optimizationMetadataSchema} from '../modules/storyboard/promptOptimizationSchema';
import {attachmentsSchema, attachmentIdsSchema} from '../modules/assets/creationAttachments';
import {agentSettingsSchema} from '../modules/agent/agentProject';

const keys = ["h3-creation-draft-v1", "h3-recent-save-directories-v1", "h3-studio-draft-v1", "h3-home-layout-v1", "h3-studio-entry-v1", "h3-agent-draft-v1", "h3-assistant-ui-v1", "h3-canvas-pending-draft-v1"] as const;
const agentCreationSchema = z.object({
    requestId: z.string().uuid(),
    name: z.string().min(1).max(120),
    directory: z.string().min(1).max(4096),
    prompt: z.string().max(12000),
    attachmentIds: attachmentIdsSchema,
    settings: agentSettingsSchema
});
const agentDraftSchema = z.object({
    version: z.literal(1),
    draftId: z.string().max(128),
    projectId: z.string().max(128),
    prompt: z.string().max(12000),
    attachments: attachmentsSchema,
    referenceIds: z.array(z.string().max(128)).max(16),
    referenceVersions: z.record(z.string().max(128), z.string().max(128)).optional(),
    canvasId: z.string().max(128).optional(),
    scopeShotId: z.string().max(128).optional(),
    settings: agentSettingsSchema.optional(),
    pendingContent: z.string().max(32000).optional()
}).strict();
const assistantUiSchema = z.object({
    version: z.literal(1), projects: z.record(z.string().max(128), z.object({
        visible: z.boolean().optional(),
        width: z.number().min(1).max(5000).optional(),
        height: z.number().min(1).max(5000).optional(),
        draft: agentDraftSchema.optional(),
        conversationId: z.string().max(128).optional(),
        drafts: z.record(z.string().max(128), agentDraftSchema).refine(value => Object.keys(value).length <= 100).optional(),
    }).strict()).refine(value => Object.keys(value).length <= 200)
}).strict();
const canvasDraftSchema = z.object({
    projectId: z.string().max(128), canvasId: z.string().max(128),
    version: z.literal(1), commandId: z.string().uuid(), expectedDocumentRevision: z.number().int().nonnegative(),
    name: z.string().max(120), document: z.record(z.string(), z.unknown()), updatedAt: z.number().int()
}).strict();
const studioEntrySchema = z.object({
    version: z.literal(1),
    mode: z.enum(['conversation', 'canvas']),
    creation: z.object({
        requestId: z.string().uuid(),
        name: z.string().min(1).max(120),
        directory: z.string().min(1).max(4096)
    }).strict().nullable()
}).strict();
const keySchema = z.enum(keys);
const draftSchema = z.object({
    attachments: attachmentsSchema.optional(), useAttachmentImages: z.boolean().optional(),
    version: z.literal(1),
    draftId: z.string().min(1).max(128),
    prompt: z.string().max(100_000),
    textMode: z.enum(["model", "rules"]).default("rules"),
    textModelId: z.string().max(200).default(""),
    saveDirectory: z.string().max(4096).default(""),
    videoResolution: z.string().max(30).optional(),
    storyboard: z.object({
        duration: z.number().min(0.1).max(120), shotCount: z.number().int().min(1).max(24),
        ratio: z.string().max(30), style: z.string().max(1000), pace: z.string().max(1000),
        analysis: z.record(z.string(), z.unknown()).optional(), plan: z.record(z.string(), z.unknown()).optional(),
        audioPlan: z.object({
            bgm: z.string(),
            ambience: z.string(),
            voice: z.string(),
            subtitleStyle: z.string()
        }).optional(),
        storyBible: z.object({
            premise: z.string(),
            characters: z.string(),
            setting: z.string(),
            visualRules: z.string()
        }).optional(),
        editedFields: z.array(z.enum(['premise', 'characters', 'setting', 'visualRules'])).max(4),
        automaticVisualRuleTokens: z.array(z.string()).max(10),
    }).strict().optional(),
}).strict();
const directoriesSchema = z.array(z.string().min(1).max(4096)).max(5);
const homeLayoutSchema = z.object({version: z.literal(1), sidebarCollapsed: z.boolean()}).strict();
const imageParamsSchema = z.object({
    ratio: z.string().max(20),
    resolution: z.string().max(30),
    count: z.number().int().min(1).max(4),
    background: z.string().max(30)
});
const studioSchema = z.object({
    attachments: attachmentsSchema.optional(),
    useAttachmentImages: z.boolean().optional(),
    version: z.literal(1),
    draftId: z.string().max(128),
    prompt: z.string().max(100_000),
    generationType: z.enum(['video', 'image', 'agent']),
    textChoice: z.string().max(200),
    imageModelId: z.string().max(200),
    videoResolution: z.string().max(30).optional(),
    params: imageParamsSchema,
    originalPrompt: z.string().max(100_000),
    paramsByModel: z.record(z.string().max(200), imageParamsSchema).optional(),
    optimizationOptions: optimizationOptionsSchema.optional(),
    agentSettings: agentSettingsSchema.optional(),
    agentCreation: agentCreationSchema.nullable().optional(),
    suggestion: z.object({
        prompt: z.string().max(12_000),
        modelId: z.string().max(200),
        modelName: z.string().max(500),
        context: z.string().max(640_000),
        optimization: optimizationMetadataSchema.optional()
    }).nullable(),
    creation: z.object({
        attachmentIds: attachmentIdsSchema.optional(),
        useAttachmentImages: z.boolean().optional(),
        requestId: z.string().uuid(),
        prompt: z.string().max(12_000),
        modelId: z.string().max(200),
        directory: z.string().max(4096),
        params: imageParamsSchema
    }).nullable(),
}).strict();

/** Only UI state is exposed; model credentials and other settings are not addressable. */
export function installUiState(app: Express, db: Database) {
    // Video descriptions and their pre-optimization originals can be long.
    app.use("/api/ui-state/h3-studio-draft-v1", express.json({limit: "2mb"}));
    app.use("/api/ui-state/h3-agent-draft-v1", express.json({limit: "2mb"}));
    app.use("/api/ui-state/h3-assistant-ui-v1", express.json({limit: "4mb"}));
    app.use("/api/ui-state/h3-canvas-pending-draft-v1", express.json({limit: "16mb"}));
    app.use("/api/ui-state", express.json({limit: "128kb"}));
    app.get("/api/ui-state", (_req, res) => {
        const data: Record<string, unknown> = {};
        for (const key of keys) {
            const row = db.query("SELECT value FROM settings WHERE key=?").get("ui." + key) as { value: string } | null;
            if (row) data[key] = JSON.parse(row.value);
        }
        res.json({code: 200, data, message: "成功"});
    });
    app.put("/api/ui-state/:key", (req, res) => {
        const key = keySchema.parse(req.params.key);
        const schema = key === keys[0] ? draftSchema : key === keys[1] ? directoriesSchema : key === keys[2] ? studioSchema : key === keys[3] ? homeLayoutSchema : key === keys[5] ? agentDraftSchema : key === keys[6] ? assistantUiSchema : key === 'h3-canvas-pending-draft-v1' ? canvasDraftSchema : studioEntrySchema;
        const {value} = z.object({value: schema.nullable()}).strict().parse(req.body);
        // Keep a null tombstone so an old localStorage entry cannot resurrect a cancelled draft.
        db.query("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
            .run("ui." + key, JSON.stringify(value));
        res.json({code: 200, data: value, message: "已保存"});
    });
}
