import type {Database} from "bun:sqlite";
import {z} from "zod";
import {modelError} from "../models/modelStore";
import type {VideoFrames} from "@h3-video/shared/videoFrames";
import {videoIssueTypes, type VideoReview} from "@h3-video/shared/videoReview";

export const videoReviewInputSchema = z.object({
    expectedRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    issues: z.array(z.object({
        frameIndex: z.number().int().min(0),
        categories: z.array(z.enum(videoIssueTypes)).max(videoIssueTypes.length),
        note: z.string().max(1500),
    }).strict()).max(6),
    instructions: z.string().max(4000),
}).strict();

/** Reviews have their own revision and row: extraction updates cannot overwrite human notes. */
export function createVideoReviews(options: {
    db: Database;
    projectExists: (id: string) => boolean;
    frames: (projectId: string, frameSetId: string) => VideoFrames | null;
}) {
    const {db} = options;
    db.exec(`CREATE TABLE IF NOT EXISTS video_reviews
             (
                 frameSetId
                 TEXT
                 PRIMARY
                 KEY,
                 projectId
                 TEXT
                 NOT
                 NULL,
                 data
                 TEXT
                 NOT
                 NULL
             )`);

    function source(projectId: string, frameSetId: string) {
        const frames = options.projectExists(projectId) ? options.frames(projectId, frameSetId) : null;
        if (!frames) throw modelError("FRAMES_NOT_FOUND", "当前版本的抽帧记录不存在", 404);
        return frames;
    }

    function read(frames: VideoFrames): VideoReview {
        const row = db.query("SELECT data FROM video_reviews WHERE frameSetId=? AND projectId=?").get(frames.id, frames.projectId) as {
            data: string
        } | null;
        return row ? JSON.parse(row.data) : {
            projectId: frames.projectId,
            frameSetId: frames.id,
            sourceUrl: frames.sourceUrl,
            revision: 0,
            updatedAt: 0,
            issues: [],
            instructions: ""
        };
    }

    function get(projectId: string, frameSetId: string) {
        return read(source(projectId, frameSetId));
    }

    function save(projectId: string, frameSetId: string, value: unknown) {
        const input = videoReviewInputSchema.parse(value);
        return db.transaction(() => {
            const frames = source(projectId, frameSetId);
            if (frames.status !== "ready") throw modelError("FRAMES_NOT_READY", "抽帧尚未完成，请等待后再保存意见", 409);
            const seen = new Set<number>();
            const issues = input.issues.map(issue => {
                const frame = frames.frames.find(frame => frame.index === issue.frameIndex);
                if (!frame || seen.has(issue.frameIndex)) throw modelError("INVALID_REVIEW_FRAME", "问题标记必须对应当前版本的抽帧，且不能重复", 400);
                seen.add(issue.frameIndex);
                return {
                    frameIndex: frame.index,
                    timestamp: frame.timestamp,
                    categories: videoIssueTypes.filter(type => issue.categories.includes(type)),
                    note: issue.note
                };
            }).sort((a, b) => a.frameIndex - b.frameIndex);
            const current = read(frames);
            // A lost HTTP response can be retried without creating a false conflict or extra revision.
            if (JSON.stringify(current.issues) === JSON.stringify(issues) && current.instructions === input.instructions) return current;
            if (current.revision !== input.expectedRevision) throw modelError("REVIEW_CONFLICT", "此版本的意见已在其他窗口更新，当前输入已保留，请比较后选择要保存的内容", 409);
            const next: VideoReview = {
                projectId,
                frameSetId,
                sourceUrl: frames.sourceUrl,
                revision: current.revision + 1,
                updatedAt: Date.now(),
                issues,
                instructions: input.instructions
            };
            db.query("INSERT INTO video_reviews VALUES(?,?,?) ON CONFLICT(frameSetId) DO UPDATE SET data=excluded.data").run(frameSetId, projectId, JSON.stringify(next));
            return next;
        }).immediate();
    }

    return {get, save};
}
