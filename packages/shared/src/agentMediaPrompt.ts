import type {AgentState, AgentTask} from './agentProject';
import {assetProductionPrompt} from './assetWorkflow';

/** The editor and task submission must show and send the same effective prompt. */
export function agentMediaPrompt(state: Pick<AgentState, 'artifacts'>, kind: AgentTask['kind'], targetId: string) {
    if (kind === 'asset') {
        const asset = state.artifacts.assets.find(item => item.id === targetId);
        return asset ? assetProductionPrompt(asset) : '';
    }
    const shot = state.artifacts.shots.find(item => item.id === targetId);
    if (!shot) return '';
    const override = kind === 'video' ? shot.videoPrompt : shot.imagePrompt;
    if (override !== undefined) return override;
    const looks = shot.characterLooks?.map(binding => {
        const character = state.artifacts.assets.find(item => item.id === binding.characterId);
        const look = state.artifacts.assets.find(item => item.id === binding.lookId);
        return `本镜人物造型：${character?.title || binding.characterId} → ${look?.title || binding.lookId}${look?.clothing ? '；服装：' + look.clothing : ''}${look?.hairMakeup ? '；妆发：' + look.hairMakeup : ''}`;
    }) || [];
    return [shot.prompt || shot.script, `画面：${shot.script}`, ...looks,
        state.artifacts.characters && `人物：${state.artifacts.characters}`,
        state.artifacts.setting && `场景：${state.artifacts.setting}`,
        state.artifacts.style && `风格：${state.artifacts.style}`,
        shot.camera && `运镜：${shot.camera}`, shot.narration && `声音：${shot.narration}`,
        shot.subtitle && '字幕由后期叠加，画面预留安全区，不在图像中生成字幕'].filter(Boolean).join('\n');
}
