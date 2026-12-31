export type ShotPromptData =
    {
        storyBible?: { premise?: string; characters?: string; setting?: string; visualRules?: string };
    }
    & Partial<Record<'videoPrompt' | 'prompt' | 'storyBeat' | 'startState' | 'action' | 'endState' | 'continuityNotes' | 'screenText' | 'overlayText' | 'audioCue' | 'transition' | 'camera', string>>;

export function effectiveShotPrompt(data: ShotPromptData) {
    const base = data.videoPrompt ?? data.prompt ?? "";
    const bible = data.storyBible;
    return [
        bible && "故事主线：" + bible.premise,
        bible && "人物统一设定：" + bible.characters,
        bible && "场景统一设定：" + bible.setting,
        bible && "视觉统一规则：" + bible.visualRules,
        data.storyBeat && "本镜头剧情推进：" + data.storyBeat,
        data.startState && "镜头开始状态：" + data.startState,
        data.action && "本镜头动作：" + data.action,
        data.endState && "镜头结束状态：" + data.endState,
        data.continuityNotes,
        data.screenText && "画面内必须准确显示的文字：" + data.screenText,
        data.overlayText && "为后期叠加文案预留安全区域，不要直接生成这些文字：" + data.overlayText,
        data.audioCue && "声音设计提示（后期音轨）：" + data.audioCue,
        data.transition && "剪辑转场交接点：" + data.transition,
        data.camera && "运镜：" + data.camera,
        "生成内容：" + base,
    ].filter(Boolean).join("。") + "。";
}
