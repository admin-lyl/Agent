import {expect, test} from "bun:test";
import {mkdtempSync, mkdirSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {findMediaToolDirectory} from "../src/modules/media/ffmpegFrames";
import {frameAnalysisSegments, gridTileName, mediaOutputName, mediaToolSchema, parseSceneTimes, separateOutputNames} from "../src/routes/mediaTools";

test("finds a bundled ffmpeg bin directory next to the project", () => {
  const root = mkdtempSync(join(tmpdir(), "h3-media-tools-"));
  try {
    mkdirSync(join(root, "ffmpeg-n9.1", "bin"), {recursive: true});
    expect(findMediaToolDirectory(root, "win32")).toBeUndefined();
    writeFileSync(join(root, "ffmpeg-n9.1", "bin", "ffmpeg.exe"), "");
    expect(findMediaToolDirectory(root, "win32")).toBeUndefined();
    writeFileSync(join(root, "ffmpeg-n9.1", "bin", "ffprobe.exe"), "");
    expect(findMediaToolDirectory(root, "win32")).toBe(join(root, "ffmpeg-n9.1", "bin"));
    writeFileSync(join(root, "ffmpeg-n9.1", "bin", "ffmpeg"), "");
    writeFileSync(join(root, "ffmpeg-n9.1", "bin", "ffprobe"), "");
    expect(findMediaToolDirectory(root, "linux")).toBe(join(root, "ffmpeg-n9.1", "bin"));
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
});

test("media output names always use the tool extension and strip unsafe characters", () => {
  expect(mediaOutputName("extractAudio", "demo")).toBe("demo.mp3");
  expect(mediaOutputName("extractAudio", "demo.mp4")).toBe("demo.mp3");
  expect(mediaOutputName("cutClip", "../片段:01")).toBe(".._片段_01.mp4");
  expect(mediaOutputName("extractFrame", "frame.JPG")).toBe("frame.jpg");
  expect(mediaOutputName("extractAudio", "")).toBe("extractAudio.mp3");
  expect(mediaOutputName("detectScenes", "anything")).toBe("");
});

test("scene parsing adds the opening frame and keeps sorted bounded timestamps", () => {
  const output = [
    "frame:0 pts:100 pts_time:0.5",
    "frame:1 pts:200 pts_time:1.25",
    "frame:2 pts:200 pts_time:1.25",
    "frame:3 pts:300 pts_time:8",
  ].join("\n");
  expect(parseSceneTimes(output, 5)).toEqual([0, 0.5, 1.25]);
  expect(parseSceneTimes("")).toEqual([0]);
  expect(parseSceneTimes("pts_time:0.12345")).toEqual([0, 0.123]);
});

test("scene segments use real cut timestamps and are evenly reduced when too many", () => {
  expect(frameAnalysisSegments([0, 2.5, 5])).toEqual([
    {index: 1, start: 0, end: 2.5},
    {index: 2, start: 2.5, end: 5},
    {index: 3, start: 5, end: undefined},
  ]);
  expect(frameAnalysisSegments([3, 0, 3, 1])).toEqual([
    {index: 1, start: 0, end: 1},
    {index: 2, start: 1, end: 3},
    {index: 3, start: 3, end: undefined},
  ]);
  const many = Array.from({length: 30}, (_, index) => index);
  const segments = frameAnalysisSegments(many);
  expect(segments).toHaveLength(12);
  expect(segments[0]?.start).toBe(0);
  expect(segments[11]?.start).toBe(29);
});

test("media tool requests validate tool-specific params", () => {
  const base = {source: "/uploads/a.mp4", canvasId: "canvas", nodeId: "node"};
  expect(mediaToolSchema.parse({...base, tool: "extractAudio"}).tool).toBe("extractAudio");
  expect(mediaToolSchema.parse({...base, tool: "analyzeVideo"}).tool).toBe("analyzeVideo");
  expect(mediaToolSchema.safeParse({...base, tool: "cutClip"}).success).toBe(true);
  expect(() => mediaToolSchema.parse({...base, tool: "cutClip", duration: 0})).toThrow();
  expect(() => mediaToolSchema.parse({...base, tool: "other"})).toThrow();
  expect(mediaToolSchema.parse({...base, tool: "splitGrid", rows: 2, cols: 3}).cols).toBe(3);
  expect(mediaToolSchema.parse({...base, tool: "panoramaCapture", yaw: -30, pitch: 10, fov: 90}).fov).toBe(90);
  expect(mediaToolSchema.parse({...base, tool: "separateAV"}).tool).toBe("separateAV");
  expect(() => mediaToolSchema.parse({...base, tool: "splitGrid", rows: 7})).toThrow();
  expect(() => mediaToolSchema.parse({...base, tool: "panoramaCapture", pitch: 91})).toThrow();
});

test("separate and grid outputs keep distinct safe names", () => {
  expect(separateOutputNames("镜头1.mp4")).toEqual({audio: "镜头1-音频.mp3", video: "镜头1-视频.mp4"});
  expect(separateOutputNames("")).toEqual({audio: "separate-音频.mp3", video: "separate-视频.mp4"});
  expect(gridTileName("海报.png", 0, 1)).toBe("海报-宫格-1-2.png");
  expect(gridTileName(undefined, 2, 0)).toBe("grid-宫格-3-1.png");
});
