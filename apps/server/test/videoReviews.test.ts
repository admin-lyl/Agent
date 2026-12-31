import { afterEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createVideoReviews } from "../src/modules/media/videoReviews";
import type { VideoFrames } from "@h3-video/shared/videoFrames";
import { generationTasksFixture } from "./fixtures/generationTasks";

const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => { for (const action of cleanup.splice(0).reverse()) await action(); });
function temp() { const path = mkdtempSync(join(tmpdir(), "h3-video-review-")); cleanup.push(() => rmSync(path, { recursive: true, force: true })); return path; }
function frames(id = "v1", projectId = "project"): VideoFrames {
  return { id, projectId, sourceUrl: `/api/projects/${projectId}/assets?path=assets/c/n/${id}.mp4`, status: "ready", completed: 3, total: 3, duration: 4, updatedAt: 100,
    frames: [{ index: 0, timestamp: 0, url: "first.jpg" }, { index: 16, timestamp: 1.6, url: "middle.jpg" }, { index: 39, timestamp: 3.9, url: "last.jpg" }] };
}
function service(db: Database, versions = [frames(), frames("v2")]) {
  return createVideoReviews({ db, projectExists: id => id === "project", frames: (projectId, id) => versions.find(item => item.projectId === projectId && item.id === id) ?? null });
}
const input = { expectedRevision: 0, issues: [{ frameIndex: 16, categories: ["anatomy"], note: "右手多余手指" }], instructions: "修正手部，保留人物与背景" };

test("review persists across reopening, stays isolated by version, and keeps trusted frame timestamps", () => {
  const path = join(temp(), "review.sqlite");
  let db = new Database(path); cleanup.push(() => db.close());
  const versions = [frames(), frames("v2")], original = JSON.stringify(versions);
  let reviews = service(db, versions);
  expect(reviews.get("project", "v1")).toMatchObject({ revision: 0, issues: [], instructions: "" });
  expect(db.query("SELECT count(*) AS count FROM video_reviews").get()).toEqual({ count: 0 });
  const saved = reviews.save("project", "v1", input);
  expect(saved).toMatchObject({ revision: 1, issues: [{ frameIndex: 16, timestamp: 1.6, categories: ["anatomy"], note: "右手多余手指" }], instructions: input.instructions });
  expect(JSON.stringify(versions)).toBe(original);
  expect(reviews.get("project", "v2")).toMatchObject({ revision: 0, issues: [], instructions: "" });
  db.close(); db = new Database(path); reviews = service(db, versions);
  expect(reviews.get("project", "v1")).toEqual(saved);
  const cleared = reviews.save("project", "v1", { ...input, expectedRevision: 1, issues: [] });
  expect(cleared).toMatchObject({ revision: 2, issues: [], instructions: input.instructions });
  expect(() => reviews.save("project", "v1", input)).toThrow("其他窗口更新");
  expect(reviews.get("project", "v1")).toEqual(cleared);
});

test("retries are idempotent and stale edits cannot overwrite a later review", () => {
  const db = new Database(":memory:"); cleanup.push(() => db.close()); const reviews = service(db);
  const saved = reviews.save("project", "v1", input);
  expect(reviews.save("project", "v1", input)).toEqual(saved);
  const latest = reviews.save("project", "v1", { ...input, expectedRevision: 1, instructions: "新的修改意见" });
  expect(() => reviews.save("project", "v1", { ...input, instructions: "旧窗口修改" })).toThrow("其他窗口更新");
  expect(reviews.get("project", "v1")).toEqual(latest);
  const replaced = reviews.save("project", "v1", { ...input, expectedRevision: latest.revision, instructions: "明确选择保留本窗口意见" });
  expect(replaced.revision).toBe(3);
  const empty = reviews.save("project", "v1", { expectedRevision: 3, issues: [], instructions: "" });
  expect(empty).toMatchObject({ revision: 4, issues: [], instructions: "" });
  expect(() => reviews.save("project", "v1", input)).toThrow();
});

test("validates scope, frame membership, limits and category types without modifying existing records", () => {
  const db = new Database(":memory:"); cleanup.push(() => db.close());
  const versions = [frames(), { ...frames("pending"), status: "running" as const }], reviews = service(db, versions);
  const saved = reviews.save("project", "v1", input);
  expect(() => reviews.get("foreign", "v1")).toThrow();
  expect(() => reviews.save("foreign", "v1", input)).toThrow();
  expect(() => reviews.save("project", "pending", input)).toThrow("尚未完成");
  for (const invalid of [
    { ...input, expectedRevision: 1, issues: [{ frameIndex: 1, categories: [], note: "" }] },
    { ...input, expectedRevision: 1, issues: [input.issues[0], input.issues[0]] },
    { ...input, expectedRevision: 1, instructions: "x".repeat(4001) },
    { ...input, expectedRevision: 1, issues: [{ ...input.issues[0], note: "x".repeat(1501) }] },
    { ...input, expectedRevision: 1, issues: [{ ...input.issues[0], categories: ["invalid"] }] },
    { ...input, expectedRevision: 1, issues: [{ ...input.issues[0], timestamp: 99 }] },
  ]) expect(() => reviews.save("project", "v1", invalid)).toThrow();
  expect(reviews.get("project", "v1")).toEqual(saved);
  expect(reviews.save("project", "v1", { ...input, expectedRevision: 1, issues: [{ frameIndex: 0, categories: ["text", "anatomy", "text"], note: "" }] }).issues[0]?.categories).toEqual(["anatomy", "text"]);
});

test("API reads and saves per-version opinions, rejects conflicting requests and never submits generation", async () => {
  const f = await generationTasksFixture(temp()); cleanup.push(() => f.close());
  const row = frames("api-version", f.project.id);
  f.runtime.database.query("INSERT INTO video_frame_jobs VALUES(?,?,?,?)").run(row.id, row.projectId, row.status, JSON.stringify(row));
  const base = `${f.runtime.url}/api/projects/${f.project.id}/video-frames/${row.id}/review`;
  const put = (body: unknown, url = base) => fetch(url, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  expect((await (await fetch(base)).json()).data.revision).toBe(0);
  const responses = await Promise.all([put(input), put({ ...input, instructions: "另一个窗口" })]);
  expect(responses.map(response => response.status).sort()).toEqual([200, 409]);
  const saved = (await (await fetch(base)).json()).data;
  expect(saved.revision).toBe(1);
  expect((await put({ ...input, issues: [{ frameIndex: 999, categories: [], note: "" }] })).status).toBe(400);
  expect((await put(input, base.replace(f.project.id, "foreign"))).status).toBe(404);
  expect((await fetch(base.replace(row.id, "missing"))).status).toBe(404);
  expect((await (await fetch(base)).json()).data).toEqual(saved);
  expect(f.store.findJob(f.job.id)?.status).toBe("running"); expect(f.controls.submissions).toBe(0);
  expect(f.runtime.database.query("SELECT data FROM video_frame_jobs WHERE id=?").get(row.id)).toEqual({ data: JSON.stringify(row) });
});
