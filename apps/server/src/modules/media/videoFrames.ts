import type {Database} from "bun:sqlite";
import {createHash} from "node:crypto";
import {statSync} from "node:fs";
import {mkdtemp, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {
    normalizeProjectAssetPath,
    projectAssetAbsolute,
    readProjectAsset,
    writeProjectAsset
} from "../project/projectAssets";
import {extractVideoFrames} from "./ffmpegFrames";
import {modelError} from "../models/modelStore";
import type {ComfyFile} from "../models/h3Client";
import type {VideoFrames} from "@h3-video/shared/videoFrames";

type Project = { id: string; directory: string };
const policy = "six-frames-v1";

/** Only project-owned assets and the application's legacy output route are accepted. */
function sourceFor(projectId: string, sourceUrl: string) {
    if (!sourceUrl.startsWith("/api/") || sourceUrl.includes("\\")) throw modelError("INVALID_FRAME_SOURCE", "只能抽取本项目生成的视频", 400);
    const url = new URL(sourceUrl, "http://localhost");
    if (url.pathname === `/api/projects/${encodeURIComponent(projectId)}/assets`) {
        const path = normalizeProjectAssetPath(url.searchParams.get("path") || "");
        if (!/\.(mp4|webm|mov|mkv)$/i.test(path)) throw modelError("INVALID_FRAME_SOURCE", "抽帧来源必须是视频", 400);
        return {url: `${url.pathname}?${new URLSearchParams({path})}`, path};
    }
    if (url.pathname === "/api/model/output" && url.searchParams.get("project") === projectId) {
        const filename = url.searchParams.get("filename") || "";
        if (!/^[^/\\]+\.(mp4|webm|mov|mkv)$/i.test(filename) || (url.searchParams.get("type") || "output") !== "output") throw modelError("INVALID_FRAME_SOURCE", "无效的视频输出", 400);
        const file: ComfyFile = {filename, subfolder: url.searchParams.get("subfolder") || "", type: "output"};
        return {
            url: `/api/model/output?${new URLSearchParams({
                filename,
                subfolder: file.subfolder!,
                type: "output",
                project: projectId
            })}`, file
        };
    }
    throw modelError("INVALID_FRAME_SOURCE", "只能抽取本项目生成的视频", 400);
}

export function canonicalVideoSource(projectId: string, url: string) {
    return sourceFor(projectId, url).url;
}

export function createVideoFrames(options: {
    db: Database;
    findProject: (id: string) => Project | null;
    readLegacy: (file: ComfyFile, signal: AbortSignal) => Promise<Response>;
    extract?: typeof extractVideoFrames;
}) {
    const {db} = options;
    db.exec(`CREATE TABLE IF NOT EXISTS video_frame_jobs
             (
                 id
                 TEXT
                 PRIMARY
                 KEY,
                 projectId
                 TEXT
                 NOT
                 NULL,
                 status
                 TEXT
                 NOT
                 NULL,
                 data
                 TEXT
                 NOT
                 NULL
             );
    CREATE INDEX IF NOT EXISTS video_frame_jobs_queue ON video_frame_jobs(status);`);
    let stopped = false;
    let work: Promise<void> | undefined;
    let controller: AbortController | undefined;
    const get = (projectId: string, id: string): VideoFrames | null => {
        const row = db.query("SELECT data FROM video_frame_jobs WHERE id=? AND projectId=?").get(id, projectId) as {
            data: string
        } | null;
        return row ? JSON.parse(row.data) : null;
    };

    function save(job: VideoFrames) {
        job.updatedAt = Date.now();
        db.query("INSERT INTO video_frame_jobs VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET status=excluded.status,data=excluded.data").run(job.id, job.projectId, job.status, JSON.stringify(job));
    }

    function cachedFramesExist(job: VideoFrames) {
        const project = options.findProject(job.projectId);
        if (!project || !job.frames.length) return false;
        return job.frames.every(frame => {
            try {
                const url = new URL(frame.url, "http://localhost");
                const path = url.searchParams.get("path") || "";
                if (url.pathname !== `/api/projects/${encodeURIComponent(job.projectId)}/assets` || !path.startsWith(`assets/frame-review/${job.id}/`)) return false;
                const file = statSync(projectAssetAbsolute(project.directory, path).absolute);
                return file.isFile() && file.size > 0;
            } catch {
                return false;
            }
        });
    }

    function ensure(projectId: string, sourceUrl: string, retry = false) {
        if (!options.findProject(projectId)) throw modelError("PROJECT_NOT_FOUND", "项目不存在", 404);
        const source = sourceFor(projectId, sourceUrl);
        const id = createHash("sha256").update(`${policy}\n${projectId}\n${source.url}`).digest("hex");
        let job = get(projectId, id);
        if (!job) {
            job = {
                id,
                projectId,
                sourceUrl: source.url,
                status: "queued",
                completed: 0,
                total: 6,
                frames: [],
                updatedAt: Date.now()
            };
            save(job);
        } else if (retry && job.status === "failed" || job.status === "ready" && !cachedFramesExist(job)) {
            // Keep the stable frame-set ID (and review association). processJob removes
            // any remaining images before replacing the missing cache, never the video.
            job = {...job, status: "queued", error: undefined, posterUrl: undefined, completed: 0};
            save(job);
        }
        kick();
        return job;
    }

    async function processJob(job: VideoFrames, signal: AbortSignal) {
        const project = options.findProject(job.projectId);
        if (!project) {
            db.query("DELETE FROM video_frame_jobs WHERE id=?").run(job.id);
            return;
        }
        let directory: string | undefined;
        const written: string[] = [];
        try {
            // Clean up only this job's partially published images after an interrupted process.
            for (const frame of job.frames) {
                const path = new URL(frame.url, "http://localhost").searchParams.get("path");
                if (path?.startsWith(`assets/frame-review/${job.id}/`)) {
                    const asset = await readProjectAsset(project.directory, path).catch(() => null);
                    if (asset) await rm(asset.absolute, {force: true});
                }
            }
            job.status = "running";
            job.completed = 0;
            job.frames = [];
            job.posterUrl = undefined;
            job.error = undefined;
            save(job);
            directory = await mkdtemp(join(tmpdir(), "h3-video-frames-"));
            const source = sourceFor(project.id, job.sourceUrl);
            let sourceFile: string;
            if (source.path) sourceFile = (await readProjectAsset(project.directory, source.path)).absolute;
            else {
                const response = await options.readLegacy(source.file!, AbortSignal.any([signal, AbortSignal.timeout(60_000)]));
                if (!response.ok || !response.body) throw new Error("无法读取旧版视频输出");
                sourceFile = join(directory, "source.mp4");
                // Stream with a hard limit rather than buffering an unbounded response.
                const reader = response.body.getReader();
                const chunks: Uint8Array[] = [];
                let size = 0;
                try {
                    while (true) {
                        signal.throwIfAborted();
                        const {value, done} = await reader.read();
                        if (done) break;
                        size += value.byteLength;
                        if (size > 100 * 1024 * 1024) throw new Error("视频超过抽帧支持的 100 MB 上限");
                        chunks.push(value);
                    }
                } finally {
                    await reader.cancel().catch(() => {
                    });
                }
                await writeFile(sourceFile, Buffer.concat(chunks));
            }
            const result = await (options.extract ?? extractVideoFrames)(sourceFile, directory, signal);
            job.duration = result.duration;
            job.total = result.frames.length;
            for (const frame of result.frames) {
                signal.throwIfAborted();
                const path = await writeProjectAsset(project.directory, "frame-review", job.id, "frame.jpg", frame.bytes);
                written.push((await readProjectAsset(project.directory, path)).absolute);
                job.frames.push({
                    index: frame.index,
                    timestamp: frame.timestamp,
                    url: `/api/projects/${encodeURIComponent(project.id)}/assets?${new URLSearchParams({path})}`
                });
                job.completed = job.frames.length;
                save(job);
            }
            signal.throwIfAborted();
            job.posterUrl = job.frames.find(frame => frame.index === result.posterIndex)?.url || job.frames[Math.floor(job.frames.length / 2)]?.url;
            job.status = "ready";
            save(job);
        } catch (error) {
            for (const file of written) await rm(file, {force: true}).catch(() => {
            });
            job.frames = [];
            job.completed = 0;
            job.posterUrl = undefined;
            job.status = signal.aborted ? "queued" : "failed";
            job.error = signal.aborted ? undefined : (error instanceof Error ? error.message : "抽帧失败").slice(-2000);
            save(job);
        } finally {
            // directory comes exclusively from mkdtemp, never from the request or a source URL.
            if (directory) await rm(directory, {recursive: true, force: true}).catch(() => {
            });
        }
    }

    async function drain() {
        while (!stopped) {
            const row = db.query("SELECT data FROM video_frame_jobs WHERE status='queued' ORDER BY rowid LIMIT 1").get() as {
                data: string
            } | null;
            if (!row) return;
            controller = new AbortController();
            await processJob(JSON.parse(row.data), controller.signal);
            controller = undefined;
        }
    }

    function kick() {
        if (stopped || work) return;
        work = Promise.resolve().then(drain).catch(error => {
            console.warn("抽帧队列暂停：", error instanceof Error ? error.message : error);
        }).finally(() => {
            work = undefined;
        });
    }

    function start() {
        // A process exit during extraction leaves a durable task that can be safely repeated.
        for (const row of db.query("SELECT data FROM video_frame_jobs WHERE status='running'").all() as {
            data: string
        }[]) {
            const job: VideoFrames = JSON.parse(row.data);
            job.status = "queued";
            save(job);
        }
        kick();
    }

    async function stop() {
        stopped = true;
        controller?.abort(new Error("抽帧已暂停，将在下次启动时继续"));
        await work;
    }

    function find(projectId: string, sourceUrl: string) {
        const source = sourceFor(projectId, sourceUrl);
        return get(projectId, createHash("sha256").update(`${policy}\n${projectId}\n${source.url}`).digest("hex"));
    }

    return {get, find, ensure, start, stop};
}
