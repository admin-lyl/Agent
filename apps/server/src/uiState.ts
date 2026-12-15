import express, { type Express } from "express";
import type { Database } from "bun:sqlite";
import { z } from "zod";

const keys = ["h3-creation-draft-v1", "h3-recent-save-directories-v1"] as const;
const keySchema = z.enum(keys);
const draftSchema = z.object({
  version: z.literal(1),
  draftId: z.string().min(1).max(128),
  prompt: z.string().max(100_000),
  textMode: z.enum(["model", "rules"]).default("rules"),
  textModelId: z.string().max(200).default(""),
  saveDirectory: z.string().max(4096).default(""),
}).strict();
const directoriesSchema = z.array(z.string().min(1).max(4096)).max(5);

/** Only UI state is exposed; model credentials and other settings are not addressable. */
export function installUiState(app: Express, db: Database) {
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
    const schema = key === keys[0] ? draftSchema : directoriesSchema;
    const { value } = z.object({ value: schema.nullable() }).strict().parse(req.body);
    // Keep a null tombstone so an old localStorage entry cannot resurrect a cancelled draft.
    db.query("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
      .run("ui." + key, JSON.stringify(value));
    res.json({ code: 200, data: value, message: "已保存" });
  });
}
