import express, { type Express } from "express";
import type { Database } from "bun:sqlite";
import { z } from "zod";
import { optimizationOptionsSchema, optimizationMetadataSchema } from './promptOptimizationSchema';
import { attachmentsSchema, attachmentIdsSchema } from './creationAttachments';

const keys = ["h3-creation-draft-v1", "h3-recent-save-directories-v1", "h3-studio-draft-v1", "h3-home-layout-v1", "h3-studio-entry-v1"] as const;
const studioEntrySchema = z.object({ version: z.literal(1), mode: z.enum(['conversation', 'canvas']), creation: z.object({ requestId: z.string().uuid(), name: z.string().min(1).max(120), directory: z.string().min(1).max(4096) }).strict().nullable() }).strict();
const keySchema = z.enum(keys);
const draftSchema = z.object({
  attachments: attachmentsSchema.optional(), useAttachmentImages: z.boolean().optional(),
  version: z.literal(1),
  draftId: z.string().min(1).max(128),
  prompt: z.string().max(100_000),
  textMode: z.enum(["model", "rules"]).default("rules"),
  textModelId: z.string().max(200).default(""),
  saveDirectory: z.string().max(4096).default(""),
}).strict();
const directoriesSchema = z.array(z.string().min(1).max(4096)).max(5);
const homeLayoutSchema = z.object({ version: z.literal(1), sidebarCollapsed: z.boolean() }).strict();
const imageParamsSchema = z.object({ ratio: z.string().max(20), resolution: z.string().max(30), count: z.number().int().min(1).max(4), background: z.string().max(30) });
const studioSchema = z.object({
  attachments: attachmentsSchema.optional(), useAttachmentImages: z.boolean().optional(),
  version: z.literal(1), draftId: z.string().max(128), prompt: z.string().max(100_000), generationType: z.enum(['video','image']),
  textChoice: z.string().max(200), imageModelId: z.string().max(200), params: imageParamsSchema, originalPrompt: z.string().max(100_000),
  paramsByModel: z.record(z.string().max(200), imageParamsSchema).optional(),
  optimizationOptions: optimizationOptionsSchema.optional(),
  suggestion: z.object({ prompt: z.string().max(12_000), modelId: z.string().max(200), modelName: z.string().max(500), context: z.string().max(640_000), optimization: optimizationMetadataSchema.optional() }).nullable(),
  creation: z.object({ attachmentIds: attachmentIdsSchema.optional(), useAttachmentImages: z.boolean().optional(), requestId: z.string().uuid(), prompt: z.string().max(12_000), modelId: z.string().max(200), directory: z.string().max(4096), params: imageParamsSchema }).nullable(),
}).strict();

/** Only UI state is exposed; model credentials and other settings are not addressable. */
export function installUiState(app: Express, db: Database) {
  // Video descriptions and their pre-optimization originals can be long.
  app.use("/api/ui-state/h3-studio-draft-v1", express.json({ limit: "2mb" }));
  app.use("/api/ui-state", express.json({ limit: "128kb" }));
  app.get("/api/ui-state", (_req, res) => {
    const data: Record<string, unknown> = {};
    for (const key of keys) {
      const row = db.query("SELECT value FROM settings WHERE key=?").get("ui." + key) as { value: string } | null;
      if (row) data[key] = JSON.parse(row.value);
    }
    res.json({ code: 200, data, message: "成功" });
  });
  app.put("/api/ui-state/:key", (req, res) => {
    const key = keySchema.parse(req.params.key);
    const schema = key === keys[0] ? draftSchema : key === keys[1] ? directoriesSchema : key === keys[2] ? studioSchema : key === keys[3] ? homeLayoutSchema : studioEntrySchema;
    const { value } = z.object({ value: schema.nullable() }).strict().parse(req.body);
    // Keep a null tombstone so an old localStorage entry cannot resurrect a cancelled draft.
    db.query("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
      .run("ui." + key, JSON.stringify(value));
    res.json({ code: 200, data: value, message: "已保存" });
  });
}
