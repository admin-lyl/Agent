import {distributeShotDurations, modelDurationFor, parseStoryboardBrief} from "./storyboardBrief";
import type {StoryboardShot, storyboardPlanSchema} from "./schema";
import type {requestH3Storyboard} from "./adapters/h3Storyboard";
import type {z} from "zod";

export function parseRequestedDuration(text: string) {
    const minute = text.match(/(\d+(?:\.\d+)?)\s*(?:分钟|分)/);
    if (minute)
        return Math.max(5, Math.min(120, Math.round(Number(minute[1]) * 60)));
    const seconds = text.match(/(\d+(?:\.\d+)?)\s*(?:秒|s)\b/i);
    return seconds ? Math.max(5, Math.min(120, Math.round(Number(seconds[1])))) : undefined;
}

export function applyStoryboardContinuity(plan: ReturnType<typeof heuristicStoryboard> | NonNullable<Awaited<ReturnType<typeof requestH3Storyboard>>>, originalPrompt: string, brief = parseStoryboardBrief(originalPrompt)) {
    const advertisement = brief.settings.contentType === "advertisement";
    const storyBible = {
        premise: brief.settings.title || originalPrompt,
        characters: advertisement
            ? "保持产品主体、海报主视觉、LOGO、品牌标识和关键元素造型一致；没有明确人物时不要虚构固定角色"
            : brief.settings.characters
                ? brief.settings.characters + "；所有镜头中人物身份、外貌、发型与服装保持一致"
                : "所有镜头中人物身份、外貌、发型与服装保持一致",
        setting: advertisement
            ? "允许主视觉、局部特写、信息版式和使用场景切换；品牌色、产品比例、材质、光效和设计语言保持一致"
            : "所有镜头中地点、时间、天气、陈设与光线保持一致",
        visualRules: [plan.style, brief.settings.paceDetail, brief.settings.ratio, ...brief.settings.visualInstructions,
            advertisement ? "按快切和卡点建立剪辑交接点；标题、卖点、价格、LOGO 和 CTA 由后期叠加，画面预留安全区，不直接生成这些文字" : "统一色彩、光线、画幅和镜头语言；无字幕、无水印",
        ].filter(Boolean).join("；"),
    };
    let previousEnd = "";
    const sourceShots = plan.shots.map((shot) => ({...shot}));
    plan.shots = sourceShots.map((shot, index) => {
        const current = shot as StoryboardShot;
        const storyBeat = current.storyBeat || current.script || current.prompt;
        // 后续镜头必须从上一镜头的真实结束状态开始，避免 Qwen 的占位文本破坏连续性。
        const startState = index === 0 ? current.startState || "故事开始：" + storyBeat : previousEnd;
        const action = current.action || storyBeat;
        const endState = current.endState || action + "完成，人物、道具和空间关系保持可供下一镜头承接的状态" + (current.transition ? `；已建立“${current.transition}”剪辑交接点` : "");
        const continuityFrom = index ? sourceShots[index - 1]?.id : undefined;
        const continuityNotes = index ? "必须从上一镜头结束状态直接开始：" + startState : "建立统一人物、场景和视觉基准";
        const effectiveVideoPrompt = ["故事主线：" + storyBible.premise, "人物统一设定：" + storyBible.characters, "场景统一设定：" + storyBible.setting, "视觉统一规则：" + storyBible.visualRules, "本镜头剧情推进：" + storyBeat, "镜头开始状态：" + startState, "本镜头动作：" + action, "镜头结束状态：" + endState, continuityNotes, current.screenText ? "画面内必须准确显示的文字：" + current.screenText.replace(/\n/g, " / ") : "", current.overlayText ? "为后期叠加文案预留清晰安全区，不要直接生成文案文字" : "", current.transition ? "镜头结尾为后期“" + current.transition + "”预留清晰剪辑点" : "", "生成内容：" + (current.videoPrompt || current.prompt)].filter(Boolean).join("。") + "。";
        previousEnd = endState;
        return {
            ...shot,
            storyBeat,
            characters: [],
            location: storyBible.setting,
            startState,
            action,
            endState,
            continuityFrom,
            continuityNotes,
            effectiveVideoPrompt
        };
    });
    return {...plan, storyBible};
}

export function heuristicStoryboard(input: z.infer<typeof storyboardPlanSchema>) {
    const brief = parseStoryboardBrief(input.prompt, input);
    const detected = brief.settings;
    const duration = detected.targetDuration ?? input.duration ?? parseRequestedDuration(input.prompt) ?? 15;
    const count = brief.explicitShots.length || input.shots || detected.shotCount || Math.max(1, Math.min(12, Math.round(duration / 5)));
    const distributedDurations = distributeShotDurations(duration, count);
    const creativeBody = input.prompt
        .replace(/\*\*/g, "")
        .split(/(?:^|\n)\s*(?:分镜脚本|时间\s+画面|拍摄(?:\s*\/\s*生成)?提示|生成提示)\s*[：:]?/i)[0] || input.prompt;
    const fragments = creativeBody.split(/[，。；;.!！？?\r\n]/).map((part) => part.replace(/^\s*(?:视频主题|主题|时长|风格|人物|BGM)\s*[：:]\s*/, "").trim()).filter(Boolean);
    const style = input.style || detected.style || "电影感";
    const cameras = ["全景建立环境，缓慢推近", "中景跟随主体动作", "近景捕捉关键细节", "特写收束情绪"];
    const phases = ["建立人物、场景与事件起点", "承接前一状态并推动主体采取行动", "呈现关键变化、转折或重要细节", "完成动作并收束情绪与结果"];
    const explicit = brief.explicitShots;
    const shots: StoryboardShot[] = Array.from({length: count}, (_, index) => {
        const authored = explicit[index];
        const fragment = authored?.scene || fragments[index % Math.max(1, fragments.length)] || input.prompt;
        const camera = cameras[index % cameras.length];
        const phaseIndex = count === 1 ? 3 : Math.min(3, Math.floor(index * 4 / count));
        const storyBeat = authored ? fragment : phases[phaseIndex] + "：" + fragment;
        const targetDuration = authored?.duration || distributedDurations[index] || 5;
        const modelDuration = modelDurationFor(targetDuration);
        return {
            id: crypto.randomUUID(),
            title: `镜头 ${index + 1}`,
            script: storyBeat,
            videoPrompt: `${storyBeat}。${camera}，${style}，保持人物、场景、光线与色彩连续；无字幕、无水印。`,
            prompt: `${storyBeat}。${camera}，${style}，保持人物、场景、光线与色彩连续；无字幕、无水印。`,
            duration: targetDuration,
            targetDuration,
            modelDuration,
            durationSource: authored ? "user" : "ai",
            camera,
            narration: authored?.narration || "",
            narrationRole: authored?.narrationRole || "",
            subtitle: authored?.subtitle || "",
            screenText: authored?.screenText || "",
            overlayText: authored?.overlayText || "",
            audioCue: authored?.audioCue || "",
            transition: authored?.transition || "",
        };
    });
    return {
        title: detected.title || input.prompt.slice(0, 40),
        source: "本地规则规划（Qwen 当前不可用）",
        model: "本地规则",
        duration,
        shots,
        ratio: input.ratio || detected.ratio || "16:9",
        style,
        detected,
    };
}
