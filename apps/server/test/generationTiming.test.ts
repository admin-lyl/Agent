import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { tmpdir } from "node:os";
import { createModelStore } from "../src/modules/models/modelStore";
import { generationDurationLabel, generationElapsedMs } from "@h3-video/shared/generationTiming";

test("job timing accumulates active segments and survives repeated terminal updates", () => {
  const db = new Database(":memory:");
  db.exec("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  const originalNow = Date.now;
  let now = 1_000_000;
  Date.now = () => now;
  try {
    const store = createModelStore(db, tmpdir());
    const job = store.createJob({ clientRequestId: "timed-image", providerId: "provider", modelId: "model" });
    expect(job).toMatchObject({ runStartedAt: now, elapsedMs: 0 });
    expect(generationDurationLabel(job, "running", now + 83_000)).toBe("已用时 1分23秒");

    now += 83_000;
    const first = store.updateJob(job.id, "succeeded");
    expect(first).toMatchObject({ elapsedMs: 83_000, finishedAt: now });
    expect(generationDurationLabel(first, "succeeded", now + 10_000)).toBe("生成耗时 1分23秒");

    now += 10_000;
    expect(store.updateJob(job.id, "succeeded", { assets: [{ url: "image.png" }] }))
      .toMatchObject({ elapsedMs: 83_000, finishedAt: first.finishedAt });

    now += 60_000;
    const resumed = store.updateJob(job.id, "running");
    expect(resumed).toMatchObject({ elapsedMs: 83_000, runStartedAt: now });
    expect(resumed.finishedAt).toBeUndefined();
    expect(generationDurationLabel(resumed, "running", now + 52_000)).toBe("已用时 2分15秒");

    now += 52_000;
    const completed = store.updateJob(job.id, "succeeded");
    expect(completed).toMatchObject({ elapsedMs: 135_000, finishedAt: now });
    expect(generationDurationLabel(completed, "succeeded")).toBe("生成耗时 2分15秒");

    now += 5_000;
    expect(store.updateJob(job.id, "detached")).toMatchObject({ elapsedMs: 135_000, finishedAt: completed.finishedAt });
    expect(generationDurationLabel(store.findJob(job.id), "stopped")).toBe("运行了 2分15秒");
  } finally {
    Date.now = originalNow;
    db.close();
  }
});

test("uncertain submissions stop local timing without guessing remote duration", () => {
  const db = new Database(":memory:");
  db.exec("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  const originalNow = Date.now;
  let now = 2_000_000;
  Date.now = () => now;
  try {
    const store = createModelStore(db, tmpdir());
    const job = store.createJob({ clientRequestId: "uncertain-video", providerId: "provider", modelId: "model" });
    now += 35_000;
    const uncertain = store.updateJob(job.id, "submission_unknown");
    now += 300_000;
    expect(generationElapsedMs(uncertain, now)).toBe(35_000);
    expect(generationDurationLabel(uncertain, "stopped", now)).toBe("运行了 35秒");
    expect(generationDurationLabel({ createdAt: now - 20_000 }, "succeeded", now)).toBeUndefined();
  } finally {
    Date.now = originalNow;
    db.close();
  }
});
