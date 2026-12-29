export type ExplicitStoryboardShot = {
    title: string;
    startTime: number;
    endTime: number;
    duration: number;
    scene: string;
    subtitle: string;
    screenText: string;
    /** 后期叠加的标题、卖点、价格或 CTA，不交给视频模型直接绘制。 */
    overlayText: string;
    narration: string;
    narrationRole: string;
    voiceType: "旁白" | "台词" | "";
    audioCue: string;
    transition: string;
};

export type DetectedStoryboardSettings = {
    title: string;
    targetDuration: number;
    shotCount: number;
    ratio: string;
    style: string;
    pace: string;
    characters: string;
    bgm: string;
    ambience: string;
    voice: string;
    subtitleStyle: string;
    paceDetail: string;
    contentType: "advertisement" | "narrative";
    visualInstructions: string[];
    explicitShotDurations: boolean;
};

const stripQuotes = (value: string) => value.trim().replace(/^[“"「『《]+|[”"」』》]+$/g, "").trim();

function lineValue(prompt: string, label: string) {
    const expression = new RegExp("^\\s*(?:[-*]\\s*)?" + label + "\\s*[：:]\\s*(.+?)\\s*$", "im");
    return prompt.match(expression)?.[1]?.trim() || "";
}

function timePointToSeconds(value: string) {
    const normalized = value.trim().replace(/[：]/g, ":").replace(/(?:秒|s)$/i, "");
    if (/^\d+(?:\.\d+)?$/.test(normalized)) return Number(normalized);
    const parts = normalized.split(":").map(Number);
    if (parts.some((part) => !Number.isFinite(part)) || parts.length < 2 || parts.length > 3) return undefined;
    return parts.length === 2
        ? parts[0]! * 60 + parts[1]!
        : parts[0]! * 3600 + parts[1]! * 60 + parts[2]!;
}

function parseTimeRange(value: string) {
    const match = value.trim().match(/^(.+?)\s*[-–—~至]\s*(.+?)$/i);
    if (!match) return undefined;
    const startTime = timePointToSeconds(match[1]!);
    const endTime = timePointToSeconds(match[2]!);
    if (startTime === undefined || endTime === undefined || endTime <= startTime) return undefined;
    return {startTime, endTime, duration: Math.round((endTime - startTime) * 100) / 100};
}

function quotedText(value: string) {
    return [...value.matchAll(/[“「『"]([^”」』"]+)[”」』"]/g)].map((match) => match[1]?.trim()).filter((item): item is string => !!item);
}

function normalizeOverlayText(value: string) {
    const hasExample = /(?:例|例如)\s*[：:]/.test(value);
    return value
        .replace(/【([^】]*)】/g, (_match, content: string) => {
            if (hasExample) return "";
            const explicitCopy = content.match(/^[^：:]+[：:]\s*(.+)$/)?.[1];
            if (explicitCopy) return explicitCopy;
            return /^(?:主标题|核心卖点\d*|信任背书\/场景词|行动信息|CTA|结尾字幕|字幕|文案)$/i.test(content.trim()) ? "" : content;
        })
        .replace(/(?:字幕|文案|画面文字)\s*[：:]\s*/g, "")
        .replace(/(?:例|例如)\s*[：:]\s*/g, "")
        .replace(/[“「『"]|[”」』"]/g, "")
        .trim();
}

function sectionValue(prompt: string, label: string, nextLabel?: string) {
    const tail = nextLabel ? `(?=\\n\\s*(?:${nextLabel})[^\\n]{0,40}[：:]|$)` : "$";
    const expression = new RegExp(`(?:^|\\n)\\s*(?:${label})(?:\\s*[：:]\\s*|\\s*)([\\s\\S]*?)${tail}`, "i");
    return prompt.match(expression)?.[1]?.trim() || "";
}

function parseExplicitShots(prompt: string): ExplicitStoryboardShot[] {
    const shots: ExplicitStoryboardShot[] = [];
    for (const line of prompt.split(/\r?\n/)) {
        const trimmed = line.trim();
        const cells = trimmed.includes("|")
            ? trimmed.replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim())
            : trimmed.split(/\t+|\s{2,}/).map((cell) => cell.trim());
        if (cells.length < 3) continue;
        // 兼容“时间 | 画面 | 字幕”和“序号 | 0:00–0:03 | 画面 | 文案 | 音效 | 转场”。
        const timeIndex = cells.findIndex((cell, index) => index < 3 && !!parseTimeRange(cell));
        if (timeIndex < 0) continue;
        const time = parseTimeRange(cells[timeIndex]!);
        if (!time) continue;
        const {startTime, endTime, duration} = time;
        const scene = cells[timeIndex + 1] || "";
        const copyCell = cells[timeIndex + 2] || "";
        const audioCell = cells[timeIndex + 3] || "";
        const transition = cells[timeIndex + 4] || "";
        const voiceCell = [copyCell, audioCell].filter(Boolean).join(" | ");
        const sceneCaptions = quotedText(scene);
        const copyCaptions = quotedText(copyCell);
        const subtitle = stripQuotes(copyCell.match(/字幕\s*[：:]\s*([^；;|]+)/)?.[1] || (copyCell.includes("字幕") ? sceneCaptions.join("\n") : ""));
        const narrationMatch = voiceCell.match(/旁白\s*(?:[（(]\s*([^）)]+)\s*[）)])?\s*[：:]\s*([^；;|]+)/);
        const voicedCopy = audioCell.match(/(?:配音|台词)(?:短句)?\s*(?:[（(]\s*([^）)]+)\s*[）)])?\s*[：:]\s*[“「『"]?([^”」』"；;|]+)/);
        // JavaScript 的单词边界不会把英文角色名与相邻中文稳定地分开，
        // 因此像“A 被打断……：‘怎么了？’”不能使用 \b 来识别说话人。
        const sceneDialogue = scene.match(/(?:^|[\s，。；、])([A-Z])(?=\s|[，。；、：:])[^：:\n]{0,60}[：:]\s*[“「『"]([^”」』"]+)/);
        const narrationRole = narrationMatch?.[1]?.trim() || voicedCopy?.[1]?.trim() || sceneDialogue?.[1] || "";
        const narration = stripQuotes(narrationMatch?.[2] || voicedCopy?.[2] || sceneDialogue?.[2] || "");
        const voiceType = narrationMatch ? "旁白" : voicedCopy || sceneDialogue ? "台词" : "";
        const screenText = /手机屏幕|屏幕特写|屏幕显示|手机显示/.test(scene) ? sceneCaptions.join("\n") : "";
        const overlayText = !subtitle && !narration && copyCell && !/^(?:无|—|-)$/.test(copyCell)
            ? normalizeOverlayText(copyCell)
            : copyCaptions.length && /(?:主标题|卖点|CTA|行动|落版|文案)/i.test(copyCell) ? normalizeOverlayText(copyCell) : "";
        shots.push({
            title: "镜头 " + (shots.length + 1), startTime, endTime, duration, scene,
            subtitle, screenText, overlayText, narration, narrationRole, voiceType,
            audioCue: audioCell, transition,
        });
    }
    return shots.filter((shot) => shot.duration > 0 && shot.scene);
}

export function parseStoryboardBrief(prompt: string, overrides: {
    duration?: number;
    shots?: number;
    ratio?: string;
    style?: string;
    pace?: string
} = {}) {
    const normalized = prompt.replace(/\*\*/g, "");
    const explicitShots = parseExplicitShots(normalized);
    const topic = lineValue(normalized, "(?:视频主题|主题)");
    const explicitDuration = normalized.match(/(?:(?:视频)?时长|总时长)\s*[：:]\s*(\d+(?:\.\d+)?)\s*(分钟|分|秒|s)?/i)
        || normalized.match(/(\d+(?:\.\d+)?)\s*(分钟|分|秒|s)/i);
    let parsedDuration: number | undefined;
    if (explicitDuration) {
        parsedDuration = Number(explicitDuration[1]);
        if (explicitDuration[2] === "分钟" || explicitDuration[2] === "分") parsedDuration *= 60;
    }
    const shotDurationTotal = explicitShots.reduce((sum, shot) => sum + shot.duration, 0);
    const requestedDuration = overrides.duration ?? parsedDuration ?? (shotDurationTotal || 15);
    const targetDuration = Math.max(5, Math.min(120, Math.round(requestedDuration)));
    const explicitCount = normalized.match(/(\d+)\s*(?:个|条)\s*(?:分镜|镜头)/)?.[1];
    const ratioMatch = normalized.match(/(?:画面比例|比例|画幅)\s*[：:]?\s*(16:9|9:16|1:1|4:3|3:4)/i) || normalized.match(/(16:9|9:16|1:1|4:3|3:4)/i);
    const contentType = /海报|核心卖点|CTA|二维码|LOGO|品牌音|产品使用场景/i.test(normalized) ? "advertisement" : "narrative";
    const style = overrides.style || lineValue(normalized, "(?:视觉)?风格") || ["电影感", "纪实", "广告质感", "动画短片", "生活随拍"].find((item) => normalized.includes(item)) || (contentType === "advertisement" ? "动态海报广告" : "电影感");
    const rawPace = lineValue(normalized, "节奏");
    const pace = overrides.pace || (normalized.includes("慢节奏") || normalized.includes("舒缓")
        ? "舒缓"
        : /快节奏|节奏轻快|轻快节奏|节奏加快|短平快|快切|卡点|信息密集/.test(normalized) ? "快节奏" : "标准");
    const visualInstructions: string[] = [];
    const generationSection = normalized.match(/(?:^|\n)\s*(?:拍摄(?:\s*\/\s*生成)?|生成)提示\s*[：:]\s*([\s\S]*?)(?:\n\s*[-—]{3,}|$)/i)?.[1];
    if (generationSection) {
        visualInstructions.push(...generationSection.split(/\r?\n/).map((line) => line.replace(/^\s*[-*•]\s*/, "").trim()).filter(Boolean));
    }
    if (!overrides.pace && rawPace && !visualInstructions.includes(rawPace)) visualInstructions.unshift(rawPace);
    const inferredShots = explicitShots.length || Number(explicitCount) || overrides.shots || Math.max(1, Math.min(24, Math.ceil(targetDuration / 8)));
    const audio = lineValue(normalized, "BGM");
    const perShotAudio = explicitShots.map((shot) => shot.audioCue).filter(Boolean);
    const ambience = lineValue(normalized, "(?:环境音|音效)") || (normalized.includes("海浪声贯穿") ? "海浪环境音，贯穿全片" : [...new Set(perShotAudio)].join("；"));
    const voiceSection = sectionValue(normalized, "示例配音全文(?:（[^）]+）)?", "拍摄|生成|字幕|分镜|配音");
    const voice = stripQuotes(quotedText(voiceSection).join(" ") || voiceSection.split(/\r?\n/)[0] || "");
    const subtitleSection = sectionValue(normalized, "配音\\s*\\/\\s*字幕节奏建议|字幕节奏建议", "示例配音全文");
    const subtitleStyle = subtitleSection
        ? subtitleSection.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).join("；")
        : "底部居中白字，轻微阴影，保持画面风格";
    const inferredTitle = contentType === "advertisement"
        ? `${targetDuration}秒${(overrides.ratio || ratioMatch?.[1] || "9:16") === "9:16" ? "竖屏" : ""}动态海报广告`
        : prompt.trim().slice(0, 40);
    return {
        settings: {
            title: stripQuotes(topic).replace(/[《》]/g, "") || inferredTitle,
            targetDuration,
            shotCount: Math.max(1, Math.min(24, overrides.shots ?? inferredShots)),
            ratio: overrides.ratio || ratioMatch?.[1] || (normalized.includes("竖屏") ? "9:16" : "16:9"),
            // 确认页传入的覆盖值代表用户当前选择，应优先于原稿中的识别结果。
            style, pace, paceDetail: overrides.pace || rawPace || pace, contentType,
            characters: lineValue(normalized, "人物"),
            bgm: audio, ambience, voice, subtitleStyle, visualInstructions,
            explicitShotDurations: explicitShots.length > 0,
        } satisfies DetectedStoryboardSettings,
        explicitShots,
    };
}

export function modelDurationFor(targetDuration: number) {
    if (targetDuration <= 5) return 5;
    if (targetDuration <= 10) return 10;
    return 15;
}

export function distributeShotDurations(targetDuration: number, shotCount: number) {
    const count = Math.max(1, Math.min(24, Math.round(shotCount)));
    const total = Math.max(count * 0.1, Math.min(count * 15, targetDuration));
    const base = Math.floor((total / count) * 10) / 10;
    const durations = Array.from({length: count}, () => base);
    durations[count - 1] = Math.round((total - base * (count - 1)) * 10) / 10;
    return durations;
}

export function buildStoryboardPlanningBrief(prompt: string, overrides: {
    duration?: number;
    shots?: number;
    ratio?: string;
    style?: string;
    pace?: string
} = {}) {
    const parsed = parseStoryboardBrief(prompt, overrides);
    if (!parsed.explicitShots.length) return prompt;
    const lines = [
        "请扩写下面已经由用户明确给出的分镜，不得重新拆分、合并、调序或改写时间段。",
        "主题：" + parsed.settings.title,
        "总时长：" + parsed.settings.targetDuration + " 秒；分镜数：" + parsed.explicitShots.length + "；比例：" + parsed.settings.ratio + "；风格：" + parsed.settings.style + "；节奏：" + parsed.settings.pace,
        parsed.settings.characters ? "人物：" + parsed.settings.characters : "",
        ...parsed.explicitShots.map((shot, index) => [
            "镜头 " + (index + 1) + "（必须对应原稿第 " + (index + 1) + " 条，" + shot.duration + " 秒）",
            "用户画面：" + shot.scene,
            shot.subtitle ? "用户字幕：" + shot.subtitle.replace(/\n/g, " / ") : "用户字幕：无",
            shot.overlayText ? "后期叠加文案（必须保留，不由视频模型直接绘制）：" + shot.overlayText.replace(/\n/g, " / ") : "后期叠加文案：无",
            shot.screenText ? "画面内必须准确保留的文字：" + shot.screenText.replace(/\n/g, " / ") : "画面内指定文字：无",
            shot.narration ? "用户" + (shot.voiceType || "旁白") + (shot.narrationRole ? "（" + shot.narrationRole + "）" : "") + "：" + shot.narration : "用户旁白或台词：无",
            shot.audioCue ? "声音与配音提示：" + shot.audioCue : "声音提示：无",
            shot.transition ? "镜头结束转场：" + shot.transition : "镜头结束转场：无",
            "请只补充本镜头的景别、运镜、人物动作细节、镜头开始状态、镜头结束状态和适合视频模型的生成提示词。",
        ].join("\n")),
        "必须按镜头编号返回相同数量、相同顺序的镜头；不可合并或调换。用户画面、字幕、后期叠加文案、旁白、台词、声音提示、转场、画面内指定文字和时长是硬约束；不可用新剧情替换原画面。",
    ].filter(Boolean);
    return lines.join("\n\n");
}
