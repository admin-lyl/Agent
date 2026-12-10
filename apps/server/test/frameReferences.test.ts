import { afterEach, describe, expect, test } from "bun:test";
import { snapshotImageReference } from "../../web/src/pages/canvas/canvasApi";
import { clearFrameReference, frameReferenceHealth, lockFrameReference, migrateLegacyFrameReference } from "../../web/src/pages/canvas/frameReferences";
import type { H3NodeData } from "../../web/src/pages/canvas/nodeSpecs";

const browserGlobal = globalThis as typeof globalThis & { window?: { location: { origin: string } } };
const originalWindow = browserGlobal.window;
const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalWindow) browserGlobal.window = originalWindow;
  else delete browserGlobal.window;
});

describe("locked first-frame references", () => {
  test("keeps the immutable snapshot when its image-node source changes", () => {
    const data = { label: "视频" } as H3NodeData;
    const original = { type: "imageNode" as const, nodeId: "image-1", url: "/uploads/original.png", name: "人物.png" };
    lockFrameReference(data, "/api/projects/project-1/assets?path=assets/canvas/video/snapshot.png", original, 100);

    expect(frameReferenceHealth(data, original)).toBe("locked");
    expect(frameReferenceHealth(data, { ...original, url: "/uploads/replaced.png" })).toBe("changed");
    expect(data.referenceImageUrl).toContain("snapshot.png");
    expect(data.referenceImageSourceUrl).toBe("/uploads/original.png");
  });

  test("does not silently clear a lock when the source is disconnected", () => {
    const data = { label: "视频" } as H3NodeData;
    lockFrameReference(data, "/uploads/snapshot.png", { type: "imageNode", nodeId: "image-1", url: "/uploads/source.png", name: "来源.png" }, 100);
    expect(frameReferenceHealth(data)).toBe("missing");
    expect(data.referenceImageUrl).toBe("/uploads/snapshot.png");
    clearFrameReference(data);
    expect(frameReferenceHealth(data)).toBe("none");
  });

  test("migrates an old reference without replacing its URL", () => {
    const data = { label: "视频", referenceImageUrl: "/uploads/old.png", referenceImageName: "旧参考.png" } as H3NodeData;
    expect(migrateLegacyFrameReference(data, undefined, 100)).toBe(true);
    expect(data).toMatchObject({ referenceSourceType: "legacy", referenceImageUrl: "/uploads/old.png", referenceImageLockedAt: 100 });
  });
});

describe("first-frame snapshot input validation", () => {
  test("rejects a URL that resolves to an external origin", async () => {
    browserGlobal.window = { location: { origin: "http://h3.test" } };
    let fetchCalls = 0;
    globalThis.fetch = (async () => { fetchCalls += 1; return new Response(); }) as typeof fetch;

    await expect(snapshotImageReference("project-1", "canvas-1", "video-1", {
      url: "/\\evil.example/reference.png",
      name: "reference.png",
    })).rejects.toThrow("该地址不能用作首帧参考");
    expect(fetchCalls).toBe(0);
  });

  test("uses the response MIME type when the source name has no extension", async () => {
    browserGlobal.window = { location: { origin: "http://h3.test" } };
    const requested: string[] = [];
    globalThis.fetch = (async (input) => {
      const url = String(input);
      requested.push(url);
      if (url === "http://h3.test/uploads/character") {
        return new Response(new Uint8Array([255, 216, 255]), { headers: { "Content-Type": "image/jpeg" } });
      }
      const parsed = new URL(url, "http://h3.test");
      expect(parsed.pathname).toBe("/api/projects/project-1/assets");
      expect(parsed.searchParams.get("name")).toBe("角色定妆.jpg");
      return Response.json({
        code: 201,
        data: { path: "assets/canvas-1/video-1/snapshot.jpg", url: "/api/projects/project-1/assets?path=snapshot.jpg" },
        message: "已复制到项目",
      }, { status: 201 });
    }) as typeof fetch;

    await expect(snapshotImageReference("project-1", "canvas-1", "video-1", {
      url: "/uploads/character",
      name: "角色定妆",
    })).resolves.toBe("/api/projects/project-1/assets?path=snapshot.jpg");
    expect(requested).toHaveLength(2);
  });

  test("rejects a project asset belonging to another project", async () => {
    browserGlobal.window = { location: { origin: "http://h3.test" } };
    let fetchCalls = 0;
    globalThis.fetch = (async () => { fetchCalls += 1; return new Response(); }) as typeof fetch;

    await expect(snapshotImageReference("project-1", "canvas-1", "video-1", {
      url: "/api/projects/project-2/assets?path=assets/canvas-2/image-1/source.png",
      name: "source.png",
    })).rejects.toThrow("该地址不能用作首帧参考");
    expect(fetchCalls).toBe(0);
  });

  test("rejects an unsupported MIME type even when the name looks like an image", async () => {
    browserGlobal.window = { location: { origin: "http://h3.test" } };
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      return new Response("<svg/>", { headers: { "Content-Type": "image/svg+xml" } });
    }) as typeof fetch;

    await expect(snapshotImageReference("project-1", "canvas-1", "video-1", {
      url: "/uploads/reference.png",
      name: "reference.png",
    })).rejects.toThrow("首帧参考格式不受支持");
    expect(fetchCalls).toBe(1);
  });
});
