import type {z} from "zod";
import type {storyboardPlanSchema} from "../schema";
import {buildStoryboardPlanningBrief} from "../storyboardBrief";
import {modelError} from "../../models/modelStore";

export const H3_STORYBOARD_STYLE_IDS = new Set([
    "auto", "courseware", "whiteboard", "blackboard", "infographic", "technical", "cinematic", "documentary",
    "commercial", "product", "architectural", "food", "vintage", "animation", "cartoon", "anime", "illustration",
    "storybook", "ink", "clay", "pixel", "lowpoly", "scifi", "fantasy", "cyberpunk", "minimal", "custom",
]);

export function normalizeH3StoryboardStyle(style?: string) {
    if (!style)
        return "auto";
    if (H3_STORYBOARD_STYLE_IDS.has(style))
        return style;
    const hints: Array<[
        RegExp,
        string
    ]> = [
        [/赛博|霓虹/, "cyberpunk"], [/科幻|未来科技/, "scifi"], [/奇幻|梦境/, "fantasy"], [/绘本|水彩/, "storybook"],
        [/水墨|国风/, "ink"], [/白板/, "whiteboard"], [/黑板|板书/, "blackboard"], [/教学|课件/, "courseware"],
        [/信息图|扁平/, "infographic"], [/剖面|结构演示|技术演示/, "technical"], [/产品|棚拍|微距/, "product"],
        [/建筑|空间可视化/, "architectural"], [/美食|烹饪/, "food"], [/复古|胶片/, "vintage"], [/日系动画|动漫/, "anime"],
        [/卡通/, "cartoon"], [/动画|定格/, "animation"], [/插画/, "illustration"], [/像素/, "pixel"], [/低多边形/, "lowpoly"],
        [/广告|商业/, "commercial"], [/纪实|纪录|生活随拍/, "documentary"], [/电影|写实/, "cinematic"],
    ];
    return hints.find(([pattern]) => pattern.test(style))?.[1] ?? "auto";
}

export async function storyboardServiceError(response: Response, fallback: string) {
    const body = await response.json().catch(() => null) as {
        error?: string;
        message?: string;
    } | null;
    const detail = typeof body?.error === "string" ? body.error : typeof body?.message === "string" ? body.message : "";
    return modelError("STORYBOARD_SERVICE_ERROR", detail || `${fallback}（HTTP ${response.status}）`, 502);
}

export async function requestH3Storyboard(input: z.infer<typeof storyboardPlanSchema>, timeoutMs = 20 * 60000, connection?: {
    baseUrl: string;
    credential: string;
}, strict = false) {
    if (!connection && !process.env.H3_STORYBOARD_URL)
        return null;
    const baseUrl = (connection?.baseUrl || process.env.H3_STORYBOARD_URL || "http://127.0.0.1:8399").replace(/\/$/, "");
    // An explicit connection owns its credentials. Never try a developer's key
    // or read credentials from another application's data directory.
    const key = connection ? connection.credential : process.env.H3_STORYBOARD_KEY || "";
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const planningBrief = buildStoryboardPlanningBrief(input.prompt, input);
        const response = await fetch(`${baseUrl}/api/storyboard${key ? `?key=${encodeURIComponent(key)}` : ""}`, {
            method: "POST",
            headers: {"Content-Type": "application/json", ...(key ? {Authorization: `Bearer ${key}`} : {})},
            body: JSON.stringify({
                brief: planningBrief,
                durationSeconds: input.duration,
                segments: input.shots,
                ratio: input.ratio,
                style: normalizeH3StoryboardStyle(input.style),
                pace: input.pace
            }),
            signal: controller.signal,
            redirect: "error",
        });
        if (!response.ok)
            throw await storyboardServiceError(response, "本地分镜服务拒绝了这次规划");
        const started = await response.json() as {
            planning_id?: string;
        };
        if (!started.planning_id)
            throw modelError("STORYBOARD_SERVICE_ERROR", "本地分镜服务没有返回 planning_id", 502);
        let payload: {
            status?: string;
            message?: string;
            result?: {
                title?: string;
                source?: string;
                durationSeconds?: number;
                shots?: Array<Record<string, unknown>>;
            };
        } | undefined;
        while (!controller.signal.aborted) {
            const status = await fetch(`${baseUrl}/api/storyboard/${encodeURIComponent(started.planning_id)}${key ? `?key=${encodeURIComponent(key)}` : ""}`, {
                headers: key ? {Authorization: `Bearer ${key}`} : {}, signal: controller.signal, redirect: "error",
            });
            if (!status.ok)
                throw await storyboardServiceError(status, "本地分镜服务在查询进度时返回错误");
            payload = await status.json();
            if (payload?.status === "complete")
                break;
            if (payload?.status === "error")
                throw modelError("STORYBOARD_SERVICE_ERROR", payload.message || "本地分镜服务报告规划失败", 502);
            await new Promise((resolve) => setTimeout(resolve, 2000));
        }
        if (controller.signal.aborted)
            throw modelError("STORYBOARD_TIMEOUT", `本地分镜服务在 ${Math.round(timeoutMs / 1000)} 秒内没有完成规划，请调大该模型的超时时间后重试`, 504);
        const result = payload?.result;
        if (!result?.shots?.length)
            throw modelError("STORYBOARD_SERVICE_ERROR", "本地分镜服务返回了完成状态，但没有镜头数据", 502);
        const rawShots = result.shots;
        const shots = rawShots.map((shot, index) => {
            const videoPrompt = typeof shot.videoPrompt === "string" ? shot.videoPrompt : typeof shot.prompt === "string" ? shot.prompt : [shot.startState, shot.action, shot.endState, shot.camera].filter((item) => typeof item === "string").join("。") || input.prompt;
            const script = typeof shot.script === "string" ? shot.script : [shot.action, shot.narration].filter((item) => typeof item === "string" && item).join("\n") || videoPrompt;
            return {
                id: crypto.randomUUID(), title: typeof shot.title === "string" ? shot.title : `镜头 ${index + 1}`,
                script, videoPrompt, prompt: videoPrompt,
                duration: Number(shot.seconds) || Number(result.durationSeconds || input.duration || 15) / rawShots.length,
                camera: typeof shot.camera === "string" ? shot.camera : "中景",
                narration: typeof shot.narration === "string" ? shot.narration : "",
                narrationRole: typeof shot.narrationRole === "string" ? shot.narrationRole : "",
                overlayText: typeof shot.overlayText === "string" ? shot.overlayText : "",
                audioCue: typeof shot.audioCue === "string" ? shot.audioCue : "",
                transition: typeof shot.transition === "string" ? shot.transition : "",
                storyBeat: typeof shot.storyBeat === "string" ? shot.storyBeat : script,
                characters: Array.isArray(shot.characters) ? shot.characters.filter((item): item is string => typeof item === "string") : [],
                location: typeof shot.location === "string" ? shot.location : "",
                startState: typeof shot.startState === "string" ? shot.startState : "",
                action: typeof shot.action === "string" ? shot.action : script,
                endState: typeof shot.endState === "string" ? shot.endState : "",
                continuityNotes: "", effectiveVideoPrompt: "",
            };
        });
        return {
            title: result.title || input.prompt.slice(0, 40),
            source: result.source || "本地 Qwen",
            model: "Qwen2.5 本地",
            duration: Number(result.durationSeconds) || input.duration || 15,
            shots,
            ratio: input.ratio || "16:9",
            style: input.style || "电影感"
        };
    } catch (error) {
        // 连不上/超时仍然返回 null，让调用方回退到本地规则规划；
        // 但服务端明确给出的错误必须原样抛出，否则会被吞成「未返回分析结果」。
        if (strict && error && typeof error === "object" && "errorCode" in error)
            throw error;
        return null;
    } finally {
        clearTimeout(timer);
    }
}
