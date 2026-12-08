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
  camera: string;
  narration: string;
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

export type StoryboardPlan = {
  id?: string;
  title: string;
  source: string;
  model: string;
  duration: number;
  shots: StoryboardShot[];
  ratio: string;
  style: string;
  storyBible?: StoryBible;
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
  const shots = plan.shots.map((shot, index) => {
    const basePrompt = clean(shot.videoPrompt, shot.prompt);
    const storyBeat = clean(shot.storyBeat, clean(shot.script, basePrompt));
    const action = clean(shot.action, storyBeat);
    const startState = index === 0 ? clean(shot.startState, "故事开始：" + storyBeat) : previousEnd;
    const endState = clean(shot.endState, action + "完成，人物、道具和空间关系保持可供下一镜头承接的状态");
    const continuityFrom = index > 0 ? plan.shots[index - 1]?.id : undefined;
    const continuityNotes = index > 0 ? "必须从上一镜头结束状态直接开始：" + startState : "建立统一人物、场景和视觉基准";
    const continuityContext = [
      "故事主线：" + storyBible.premise,
      "人物统一设定：" + storyBible.characters,
      "场景统一设定：" + storyBible.setting,
      "视觉统一规则：" + storyBible.visualRules,
      "本镜头剧情推进：" + storyBeat,
      "镜头开始状态：" + startState,
      "本镜头动作：" + action,
      "镜头结束状态：" + endState,
      continuityNotes,
      "生成内容：" + basePrompt,
    ].join("。") + "。";
    previousEnd = endState;
    return { ...shot, script: clean(shot.script, storyBeat), videoPrompt: basePrompt, prompt: basePrompt, storyBeat, characters: shot.characters?.length ? shot.characters : [], location: clean(shot.location, storyBible.setting), startState, action, endState, continuityFrom, continuityNotes, effectiveVideoPrompt: continuityContext };
  });
  return { ...plan, storyBible, shots };
}

export async function planStoryboard(input: {
  prompt: string;
  duration?: number;
  shots?: number;
  ratio?: string;
  style?: string;
}) {
  let response: Response;
  try {
    response = await fetch("/api/storyboard/plan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
  } catch {
    throw new Error("无法连接 H3-Video 后端，请确认一键启动窗口仍在运行。");
  }
  const payload = await response.json().catch(() => undefined) as
    | { data?: StoryboardPlan; message?: string }
    | undefined;
  if (!response.ok || !payload?.data) throw new Error(payload?.message || "分镜规划失败");
  return payload.data;
}
