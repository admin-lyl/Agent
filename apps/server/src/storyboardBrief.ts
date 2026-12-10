export type ExplicitStoryboardShot = {
  title: string;
  startTime: number;
  endTime: number;
  duration: number;
  scene: string;
  subtitle: string;
  screenText: string;
  narration: string;
  narrationRole: string;
  voiceType: "旁白" | "台词" | "";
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
  visualInstructions: string[];
  explicitShotDurations: boolean;
};

const stripQuotes = (value: string) => value.trim().replace(/^[“"「『《]+|[”"」』》]+$/g, "").trim();

function lineValue(prompt: string, label: string) {
  const expression = new RegExp("^\\s*(?:[-*]\\s*)?" + label + "\\s*[：:]\\s*(.+?)\\s*$", "im");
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
    const time = cells[0]?.match(/^(\d+(?:\.\d+)?)\s*[-–—~至]\s*(\d+(?:\.\d+)?)\s*(?:秒|s)?$/i);
    if (!time) continue;
    const startTime = Number(time[1]);
    const endTime = Number(time[2]);
    const duration = Math.round((endTime - startTime) * 100) / 100;
    const scene = cells[1] || "";
    const voiceCell = cells.slice(2).join(" | ");
    const sceneCaptions = [...scene.matchAll(/[“"]([^”"]+)[”"]/g)].map((match) => match[1]?.trim()).filter(Boolean);
    const subtitle = stripQuotes(voiceCell.match(/字幕\s*[：:]\s*([^；;]+)/)?.[1] || (voiceCell.includes("字幕") ? sceneCaptions.join("\n") : ""));
    const narrationMatch = voiceCell.match(/旁白\s*(?:[（(]\s*([^）)]+)\s*[）)])?\s*[：:]\s*([^；;]+)/);
    // JavaScript 的单词边界不会把英文角色名与相邻中文稳定地分开，
    // 因此像“A 被打断……：‘怎么了？’”不能使用 \b 来识别说话人。
    const sceneDialogue = scene.match(/(?:^|[\s，。；、])([A-Z])(?=\s|[，。；、：:])[^：:\n]{0,60}[：:]\s*[“「『"]([^”」』"]+)/);
    const narrationRole = narrationMatch?.[1]?.trim() || sceneDialogue?.[1] || "";
    const narration = stripQuotes(narrationMatch?.[2] || sceneDialogue?.[2] || "");
    const voiceType = narrationMatch ? "旁白" : sceneDialogue ? "台词" : "";
    const screenText = /手机屏幕|屏幕特写|屏幕显示|手机显示/.test(scene) ? sceneCaptions.join("\n") : "";
    shots.push({ title: "镜头 " + (shots.length + 1), startTime, endTime, duration, scene, subtitle, screenText, narration, narrationRole, voiceType });
  }
  return shots.filter((shot) => shot.duration > 0 && shot.scene);
}

export function parseStoryboardBrief(prompt: string, overrides: { duration?: number; shots?: number; ratio?: string; style?: string; pace?: string } = {}) {
  const normalized = prompt.replace(/\*\*/g, "");
  const explicitShots = parseExplicitShots(normalized);
  const topic = lineValue(normalized, "(?:视频主题|主题)");
  const explicitDuration = normalized.match(/(?:视频)?时长\s*[：:]\s*(\d+(?:\.\d+)?)\s*(分钟|分|秒|s)?/i)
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
  const style = overrides.style || lineValue(normalized, "(?:视觉)?风格") || ["电影感", "纪实", "广告质感", "动画短片", "生活随拍"].find((item) => normalized.includes(item)) || "电影感";
  const pace = overrides.pace || (normalized.includes("慢节奏") || normalized.includes("舒缓")
    ? "舒缓"
    : /快节奏|节奏轻快|轻快节奏|节奏加快|短平快/.test(normalized) ? "快节奏" : "标准");
  const visualInstructions: string[] = [];
  const generationSection = normalized.match(/(?:^|\n)\s*(?:拍摄(?:\s*\/\s*生成)?|生成)提示\s*[：:]\s*([\s\S]*?)(?:\n\s*[-—]{3,}|$)/i)?.[1];
  if (generationSection) {
    visualInstructions.push(...generationSection.split(/\r?\n/).map((line) => line.replace(/^\s*[-*•]\s*/, "").trim()).filter(Boolean));
  }
  const inferredShots = explicitShots.length || Number(explicitCount) || overrides.shots || Math.max(1, Math.min(24, Math.ceil(targetDuration / 8)));
  const audio = lineValue(normalized, "BGM");
  const ambience = lineValue(normalized, "(?:环境音|音效)") || (normalized.includes("海浪声贯穿") ? "海浪环境音，贯穿全片" : "");
  return {
    settings: {
      title: stripQuotes(topic).replace(/[《》]/g, "") || prompt.trim().slice(0, 40),
      targetDuration,
      shotCount: Math.max(1, Math.min(24, overrides.shots ?? inferredShots)),
      ratio: overrides.ratio || ratioMatch?.[1] || (normalized.includes("竖屏") ? "9:16" : "16:9"),
      style, pace,
      characters: lineValue(normalized, "人物"),
      bgm: audio, ambience, visualInstructions,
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
  const durations = Array.from({ length: count }, () => base);
  durations[count - 1] = Math.round((total - base * (count - 1)) * 10) / 10;
  return durations;
}

export function buildStoryboardPlanningBrief(prompt: string, overrides: { duration?: number; shots?: number; ratio?: string; style?: string; pace?: string } = {}) {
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
      shot.screenText ? "画面内必须准确保留的文字：" + shot.screenText.replace(/\n/g, " / ") : "画面内指定文字：无",
      shot.narration ? "用户" + (shot.voiceType || "旁白") + (shot.narrationRole ? "（" + shot.narrationRole + "）" : "") + "：" + shot.narration : "用户旁白或台词：无",
      "请只补充本镜头的景别、运镜、人物动作细节、镜头开始状态、镜头结束状态和适合视频模型的生成提示词。",
    ].join("\n")),
    "必须按镜头编号返回相同数量、相同顺序的镜头；不可合并或调换。用户画面、字幕、旁白、台词、画面内指定文字和时长是硬约束；不可用新剧情替换原画面。",
  ].filter(Boolean);
  return lines.join("\n\n");
}
