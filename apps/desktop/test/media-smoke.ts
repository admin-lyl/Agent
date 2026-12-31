import assert from "node:assert/strict";
import {mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {join, resolve} from "node:path";
import {configureBundledRuntime} from "../src/bundledRuntime";
import {createProductionManager} from "../../server/src/modules/production/production";
import type {createH3Client} from "../../server/src/modules/models/h3Client";

const [bundle, output] = process.argv.slice(2);
if (!bundle || !output) throw new Error("Usage: media-smoke.ts <bundle> <output directory>");
delete process.env.FFMPEG_PATH;
delete process.env.FFPROBE_PATH;
assert(configureBundledRuntime(resolve(bundle, "Resources/app/runtime")));
const directory = join(output, "原生视频处理 test");
mkdirSync(directory, {recursive: true});
const source = join(directory, "示例 source.mp4");
const child = Bun.spawn([process.env.FFMPEG_PATH!, "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=blue:s=320x180:r=24", "-t", "2", "-c:v", "libx264", "-pix_fmt", "yuv420p", source], {
    stdout: "ignore",
    stderr: "pipe"
});
const diagnostic = await new Response(child.stderr).text();
assert.equal(await child.exited, 0, diagnostic);
const project = {id: "native-media", name: "Native media smoke", directory};
const canvas = {id: "canvas", file: join(directory, "canvas.json")};
writeFileSync(canvas.file, JSON.stringify({
    nodes: [1, 2].map(number => ({
        id: `node-${number}`, type: "videoGeneration", data: {
            shotId: `shot-${number}`,
            shotNumber: number,
            label: `Shot ${number}`,
            status: "done",
            videoPrompt: "existing generated clip",
            targetDuration: 0.75,
            params: {ratio: "16:9", duration: 5, fps: 24},
            url: `/api/model/output?filename=source-${number}.mp4&type=output`
        },
    })), meta: {storyboard: {title: "Media smoke", ratio: "16:9", shots: []}}
}));
const manager = createProductionManager({
    findProject: () => project, findCanvas: () => canvas, touch() {
    },
    createClient: () => ({output: async () => new Response(Bun.file(source).stream())}) as ReturnType<typeof createH3Client>,
});
manager.start(project, canvas);
const deadline = Date.now() + 30_000;
while (manager.hasPendingWork() && Date.now() < deadline) await Bun.sleep(50);
const state = manager.read(project);
assert.equal(state?.status, "done", JSON.stringify(state));
for (const shot of state!.shots) {
    assert(!shot.tailFrameError, shot.tailFrameError);
    assert(readFileSync(manager.tailFrameFile(project, shot.id)).subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])));
}
assert(await manager.ensurePoster(project));
const metadata = JSON.parse(readFileSync(join(directory, "production/media.json"), "utf8"));
assert.equal(metadata.width, 320);
assert.equal(metadata.height, 180);
assert(Math.abs(metadata.duration - 1.5) < 0.1, JSON.stringify(metadata));
writeFileSync(join(output, "media-smoke.json"), JSON.stringify({
    passed: true,
    ffmpeg: process.env.FFMPEG_PATH,
    ffprobe: process.env.FFPROBE_PATH,
    metadata,
    checks: ["native encode", "tail frames", "trim", "merge", "poster", "probe", "non-ASCII paths"]
}, null, 2));
console.info("Native FFmpeg processing passed", metadata);
