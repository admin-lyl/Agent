import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { configureBundledRuntime } from "../src/bundledRuntime";

const directories: string[] = [];
afterEach(() => { for (const path of directories.splice(0)) rmSync(path, { recursive: true, force: true }); });
function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "h3-运行依赖 test-"));
  directories.push(directory);
  mkdirSync(join(directory, "webview2"));
  for (const file of ["ffmpeg.exe", "ffprobe.exe", "webview2/msedgewebview2.exe"]) writeFileSync(join(directory, file), "test fixture");
  const manifest = { platform: process.platform, arch: process.arch, ffmpeg: { executable: "ffmpeg.exe", probe: "ffprobe.exe" }, webview2: { directory: "webview2" } };
  writeFileSync(join(directory, "runtime.json"), JSON.stringify(manifest));
  return { directory, manifest };
}
test("uses packaged media tools and private WebView2 with non-ASCII/space paths", () => {
  const { directory } = fixture();
  const env: NodeJS.ProcessEnv = { WEBVIEW2_BROWSER_EXECUTABLE_FOLDER: "obsolete-system-path" };
  expect(configureBundledRuntime(directory, env)).toBe(true);
  expect(env.FFMPEG_PATH).toBe(join(directory, "ffmpeg.exe"));
  expect(env.FFPROBE_PATH).toBe(join(directory, "ffprobe.exe"));
  expect(env.WEBVIEW2_BROWSER_EXECUTABLE_FOLDER).toBe(join(directory, "webview2"));
});
test("preserves an explicit media override but rejects missing packaged dependencies", () => {
  const { directory } = fixture();
  const env = { FFMPEG_PATH: "custom-ffmpeg", FFPROBE_PATH: "custom-ffprobe" };
  configureBundledRuntime(directory, env);
  expect(env.FFMPEG_PATH).toBe("custom-ffmpeg");
  rmSync(join(directory, "webview2/msedgewebview2.exe"));
  expect(() => configureBundledRuntime(directory, {})).toThrow("运行依赖缺失");
});
test("rejects a runtime manifest pointing outside the bundle", () => {
  const { directory, manifest } = fixture();
  manifest.ffmpeg.executable = "../external-ffmpeg.exe";
  writeFileSync(join(directory, "runtime.json"), JSON.stringify(manifest));
  expect(() => configureBundledRuntime(directory, {})).toThrow("运行依赖缺失");
});
