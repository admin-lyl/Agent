import {readFileSync} from "node:fs";
import type {ProjectCover, ProjectMedia, CoverCandidate} from "@h3-video/shared/projectCover";
import type {VideoFrames} from "@h3-video/shared/videoFrames";

type Canvas = { id: string; file: string; updatedAt: number };
type Job = {
    status: string;
    taskType?: string;
    canvasId?: string;
    nodeId?: string;
    assets?: { url: string; kind: string }[];
    inputSnapshot?: { prompt?: string; firstFrame?: { url: string } };
    updatedAt?: number
};
type Summary = {
    outputUrl?: string;
    posterUrl?: string;
    canvasId?: string;
    duration?: number;
    ratio?: string;
    status: string
};
type Video = { url: string; posterUrl?: string; canvasId: string; duration?: number; ratio?: string };

// Project cards only load application media, never arbitrary provider URLs.
function localUrl(value: unknown): string | undefined {
    return typeof value === "string" && /^\/(?:api|uploads)\//.test(value) ? value : undefined;
}

function content(value: unknown): string | undefined {
    return typeof value === "string" && value.trim() ? value.trim().slice(0, 240) : undefined;
}

export function projectPresentation(options: {
    canvases: Canvas[]; summary?: Summary; jobs: Job[];
    frames: (url: string, enqueue: boolean) => VideoFrames | null | undefined;
}) {
    const {summary, jobs} = options;
    const videos: Video[] = [], pictures: Array<{ url: string; canvasId: string }> = [],
        references: CoverCandidate[] = [];
    let prompt: string | undefined, hasImage = false, hasVideo = !!summary;
    let nodeRunning = false, nodeFailed = false;
    for (const canvas of [...options.canvases].sort((a, b) => b.updatedAt - a.updatedAt)) {
        try {
            const document = JSON.parse(readFileSync(canvas.file, "utf8"));
            prompt ||= content(document.meta?.sourcePrompt) || content(document.meta?.storyboard?.originalPrompt);
            for (const node of (Array.isArray(document.nodes) ? [...document.nodes].reverse() : [])) {
                const data = node.data || {};
                prompt ||= content(data.sourcePrompt) || content(data.prompt) || content(data.videoPrompt) || content(data.text) || content(data.script);
                const isVideo = node.type === "videoGeneration", isImage = node.type === "imageGeneration",
                    isReference = node.type === "image";
                hasVideo ||= isVideo;
                hasImage ||= isImage || isReference;
                const job = jobs.find(job => job.canvasId === canvas.id && job.nodeId === node.id);
                const status = job?.status || data.status;
                nodeRunning ||= ["submitting", "queued", "running", "checking", "materializing", "output_pending", "submission_unknown"].includes(status);
                nodeFailed ||= status === "failed";
                // The saved selection wins over a newer unselected historical result.
                const url = localUrl(data.url) || localUrl(job?.assets?.find(asset => asset.kind === (isVideo ? "video" : "image"))?.url);
                if (isVideo && url) videos.push({
                    url,
                    posterUrl: localUrl(data.tailFrameSourceUrl === data.url ? data.tailFrameUrl : undefined),
                    canvasId: canvas.id,
                    duration: Number(data.params?.duration) || undefined,
                    ratio: data.params?.ratio
                });
                if (isImage && url) pictures.push({url, canvasId: canvas.id});
                if (isReference && url) references.push({url, label: "参考图"});
                const reference = localUrl(data.referenceImageUrl) || localUrl(job?.inputSnapshot?.firstFrame?.url);
                if (reference) references.push({url: reference, label: "参考图"});
            }
        } catch { /* Another canvas or the text card can still represent this project. */
        }
    }
    // Jobs remain useful if a canvas was closed before its result was saved.
    for (const job of jobs) {
        hasVideo ||= job.taskType === "video";
        hasImage ||= job.taskType === "image";
        prompt ||= content(job.inputSnapshot?.prompt);
        for (const asset of job.assets || []) {
            const url = localUrl(asset.url);
            if (!url) continue;
            if (asset.kind === "video" && !videos.some(video => video.url === url)) videos.push({
                url,
                canvasId: job.canvasId || ""
            });
            if (asset.kind === "image" && !pictures.some(image => image.url === url)) pictures.push({
                url,
                canvasId: job.canvasId || ""
            });
        }
        const reference = localUrl(job.inputSnapshot?.firstFrame?.url);
        if (reference) references.push({url: reference, label: "参考图"});
    }
    const candidates: CoverCandidate[] = [];
    if (summary?.posterUrl) candidates.push({
        url: summary.posterUrl,
        label: summary.outputUrl ? "成片封面" : "镜头画面"
    });
    let media: ProjectMedia | undefined = summary?.outputUrl ? {
        kind: "video",
        isFinal: true,
        url: summary.outputUrl,
        posterUrl: summary.posterUrl,
        canvasId: summary.canvasId || "",
        duration: summary.duration,
        ratio: summary.ratio
    } : undefined;
    let needsVideoCover = !summary?.outputUrl;
    for (const video of videos) {
        let frames: VideoFrames | null | undefined;
        try {
            frames = options.frames(video.url, needsVideoCover);
        } catch { /* Try the next source if this legacy video cannot be read. */
        }
        const ready = frames?.status === "ready" ? frames : undefined;
        const poster = ready?.posterUrl || ready?.frames[Math.floor(ready.frames.length / 2)]?.url || video.posterUrl;
        // Queue at most one unresolved source per project. A failed source must not
        // indefinitely prevent a later usable clip from supplying the cover.
        if (poster || frames?.status === "queued" || frames?.status === "running") needsVideoCover = false;
        if (poster) candidates.push({url: poster, label: "镜头画面"});
        if (!media) media = {...video, kind: "video", isFinal: false, posterUrl: poster};
    }
    candidates.push(...pictures.map(image => ({url: image.url, label: "生成图片" as const})), ...references);
    if (!media && pictures[0]) media = {...pictures[0], kind: "image"};
    // Keep media navigation separate from the fallback used to paint its card.
    if (!media && summary?.posterUrl) media = {kind: "image", url: summary.posterUrl, canvasId: summary.canvasId || ""};
    const latest = jobs[0];
    const running = nodeRunning || jobs.some(job => ["submitting", "queued", "running", "checking", "materializing", "output_pending", "submission_unknown"].includes(job.status)) || ["queued", "generating", "checking", "merging", "stopping"].includes(summary?.status || "");
    const cover: ProjectCover = {
        candidates: candidates.filter((item, i) => candidates.findIndex(other => other.url === item.url) === i).slice(0, 16),
        kind: hasVideo ? "video" : hasImage ? "image" : "text", prompt,
        status: running ? "running" : summary?.status === "failed" || latest?.status === "failed" || !latest && nodeFailed ? "failed" : media ? "ready" : "draft",
    };
    return {media, cover};
}
