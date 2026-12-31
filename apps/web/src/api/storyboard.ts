import {backendUnavailableMessage} from "../lib/apiErrors";
import type {AttachmentSelection} from '@h3-video/shared/creationAttachments';

export type StoryboardShot = {
    id: string;
    title: string;
    /** 面向创作者阅读和编辑的镜头脚本。 */
    script?: string;
    /** 单独提交给视频模型的画面提示词。 */
    videoPrompt?: string;
    /** 兼容旧版分镜数据；新数据以 videoPrompt 为准。 */
    prompt: string;
    duration: number;
    targetDuration?: number;
    modelDuration?: number;
    durationSource?: "user" | "ai";
    subtitle?: string;
    overlayText?: string;
    audioCue?: string;
    transition?: string;
    camera: string;
    narration: string;
    narrationRole?: string;
    voiceType?: "旁白" | "台词" | "";
    screenText?: string;
    startTime?: number;
    endTime?: number;
    storyBeat?: string;
    characters?: string[];
    location?: string;
    startState?: string;
    action?: string;
    endState?: string;
    continuityFrom?: string;
    continuityNotes?: string;
    /** 已附加全局设定和前后镜头状态，可直接提交给视频模型。 */
    effectiveVideoPrompt?: string;
};

export type StoryBible = {
    premise: string;
    characters: string;
    setting: string;
    visualRules: string;
};

export type StoryboardContinuityFields = Pick<StoryboardShot, "storyBeat" | "startState" | "action" | "endState" | "continuityNotes" | "screenText" | "overlayText" | "audioCue" | "transition">;

export function buildEffectiveStoryboardPrompt(shot: StoryboardContinuityFields, storyBible: StoryBible | undefined, basePrompt: string) {
    if (!storyBible) return basePrompt;
    return [
        "故事主线：" + storyBible.premise,
        "人物统一设定：" + storyBible.characters,
        "场景统一设定：" + storyBible.setting,
        "视觉统一规则：" + storyBible.visualRules,
        "本镜头剧情推进：" + (shot.storyBeat || basePrompt),
        "镜头开始状态：" + (shot.startState || ""),
        "本镜头动作：" + (shot.action || basePrompt),
        "镜头结束状态：" + (shot.endState || ""),
        shot.continuityNotes || "",
        shot.screenText ? "画面内必须准确显示的文字：" + shot.screenText.replace(/\n/g, " / ") : "",
        shot.overlayText ? "请为后期叠加文案预留安全区域，不要在视频画面中生成这些文字：" + shot.overlayText.replace(/\n/g, " / ") : "",
        shot.transition ? "剪辑转场交接点：" + shot.transition : "",
        "生成内容：" + basePrompt,
    ].filter(Boolean).join("。") + "。";
}

export type StoryboardPlan = {
    textMode?: "model" | "rules";
    textModelId?: string;
    videoModelId?: string;
    videoResolution?: string;
    executionSource?: Record<string, unknown>;
    analysisSource?: Record<string, unknown>;
    id?: string;
    title: string;
    source: string;
    model: string;
    duration: number;
    shots: StoryboardShot[];
    ratio: string;
    style: string;
    storyBible?: StoryBible;
    detected?: {
        title: string;
        targetDuration: number;
        shotCount: number;
        ratio: string;
        style: string;
        pace: string;
        characters: string;
        bgm: string;
        ambience: string;
        voice?: string;
        subtitleStyle?: string;
        paceDetail?: string;
        contentType?: "advertisement" | "narrative";
        visualInstructions: string[];
        explicitShotDurations: boolean;
    };
    audioPlan?: { bgm: string; ambience: string; voice: string; subtitleStyle: string };
};

export type StoryboardAnalysis = {
    executionSource?: Record<string, unknown>;
    detected: NonNullable<StoryboardPlan["detected"]>;
    explicitShots: Array<{
        title: string;
        startTime: number;
        endTime: number;
        duration: number;
        scene: string;
        subtitle: string;
        screenText: string;
        overlayText: string;
        narration: string;
        narrationRole: string;
        voiceType: "旁白" | "台词" | "";
        audioCue: string;
        transition: string
    }>;
    audioPlan: NonNullable<StoryboardPlan["audioPlan"]>;
    storyBible: StoryBible;
};

const clean = (value: unknown, fallback = "") => typeof value === "string" && value.trim() ? value.trim() : fallback;

export function normalizeStoryboardContinuity(plan: StoryboardPlan, originalPrompt: string): StoryboardPlan {
    const storyBible: StoryBible = {
        premise: clean(plan.storyBible?.premise, originalPrompt),
        characters: clean(plan.storyBible?.characters, "沿用原始创意中的人物身份、外貌、发型和服装，所有镜头保持一致"),
        setting: clean(plan.storyBible?.setting, "沿用原始创意中的地点、时间、天气、陈设和光线，所有镜头保持一致"),
        visualRules: clean(plan.storyBible?.visualRules, (plan.style || "电影感") + "；统一色彩、光线、画幅和镜头语言；无字幕、无水印"),
    };
    let previousEnd = "";
    const sourceShots = plan.shots.map((shot) => ({...shot}));
    const shots = sourceShots.map((shot, index) => {
        const basePrompt = clean(shot.videoPrompt, shot.prompt);
        const storyBeat = clean(shot.storyBeat, clean(shot.script, basePrompt));
        const action = clean(shot.action, storyBeat);
        // 后续镜头强制承接上一镜头结束状态，保证确认进入画布时数据已经对齐。
        const startState = index === 0 ? clean(shot.startState, "故事开始：" + storyBeat) : previousEnd;
        const endState = clean(shot.endState, action + "完成，人物、道具和空间关系保持可供下一镜头承接的状态");
        const continuityFrom = index > 0 ? sourceShots[index - 1]?.id : undefined;
        const continuityNotes = index > 0 ? "必须从上一镜头结束状态直接开始：" + startState : "建立统一人物、场景和视觉基准";
        const continuityContext = buildEffectiveStoryboardPrompt({
            storyBeat,
            startState,
            action,
            endState,
            continuityNotes,
            screenText: shot.screenText,
            overlayText: shot.overlayText,
            audioCue: shot.audioCue,
            transition: shot.transition
        }, storyBible, basePrompt);
        previousEnd = endState;
        return {
            ...shot,
            script: clean(shot.script, storyBeat),
            videoPrompt: basePrompt,
            prompt: basePrompt,
            storyBeat,
            characters: shot.characters?.length ? shot.characters : [],
            location: clean(shot.location, storyBible.setting),
            startState,
            action,
            endState,
            continuityFrom,
            continuityNotes,
            effectiveVideoPrompt: continuityContext
        };
    });
    return {...plan, storyBible, shots};
}

export async function planStoryboard(input: AttachmentSelection & {
    textMode?: "model" | "rules";
    textModelId?: string;
    draftId?: string;
    confirmedBrief?: StoryboardAnalysis;
    prompt: string;
    duration?: number;
    shots?: number;
    ratio?: string;
    style?: string;
    pace?: string;
}) {
    let response: Response;
    try {
        response = await fetch("/api/storyboard/plan", {
            method: "POST",
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify(input),
        });
    } catch {
        throw new Error(backendUnavailableMessage);
    }
    const payload = await response.json().catch(() => undefined) as
        | { data?: StoryboardPlan; message?: string }
        | undefined;
    if (!response.ok || !payload?.data) throw new Error(payload?.message || "分镜规划失败");
    return payload.data;
}

export async function analyzeStoryboard(prompt: string, selection?: AttachmentSelection & {
    textMode: "model" | "rules";
    textModelId?: string;
    draftId?: string
}) {
    let response: Response;
    try {
        response = await fetch("/api/storyboard/analyze", {
            method: "POST",
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify({prompt, ...selection}),
        });
    } catch {
        throw new Error(backendUnavailableMessage);
    }
    const payload = await response.json().catch(() => undefined) as {
        data?: StoryboardAnalysis;
        message?: string
    } | undefined;
    if (!response.ok || !payload?.data) throw new Error(payload?.message || "创作要求识别失败");
    return payload.data;
}
