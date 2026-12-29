export type VideoContinuity = {
    storyBible?: { premise?: string; characters?: string; setting?: string; visualRules?: string };
    storyBeat?: string;
    startState?: string;
    action?: string;
    endState?: string;
    continuityNotes?: string;
    screenText?: string;
    overlayText?: string;
    audioCue?: string;
    transition?: string;
    camera?: string;
};

export function composeVideoPrompt(input: { prompt: string; continuity?: VideoContinuity }) {
    const continuity = input.continuity;
    if (!continuity) return input.prompt;
    const bible = continuity.storyBible;
    return [
        bible?.premise ? "故事主线：" + bible.premise : "",
        bible?.characters ? "人物统一设定：" + bible.characters : "",
        bible?.setting ? "场景统一设定：" + bible.setting : "",
        bible?.visualRules ? "视觉统一规则：" + bible.visualRules : "",
        continuity.storyBeat ? "本镜头剧情推进：" + continuity.storyBeat : "",
        continuity.startState ? "镜头开始状态：" + continuity.startState : "",
        continuity.action ? "本镜头动作：" + continuity.action : "",
        continuity.endState ? "镜头结束状态：" + continuity.endState : "",
        continuity.continuityNotes || "",
        continuity.screenText ? "画面内必须准确显示的文字：" + continuity.screenText.replace(/\n/g, " / ") : "",
        continuity.overlayText ? "请为后期叠加文案预留安全区域，不要在视频画面中直接生成这些文字：" + continuity.overlayText.replace(/\n/g, " / ") : "",
        continuity.audioCue ? "声音设计提示（后期音轨）：" + continuity.audioCue : "",
        continuity.transition ? "剪辑转场交接点：" + continuity.transition : "",
        continuity.camera ? "运镜：" + continuity.camera : "",
        "生成内容：" + input.prompt,
    ].filter(Boolean).join("。") + "。";
}
