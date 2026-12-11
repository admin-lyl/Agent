import type { H3NodeData } from "./nodeSpecs";

export type AssistantShot = {
  shotId: string; title: string; script: string; videoPrompt: string;
  camera?: string; transition?: string; targetDuration?: number;
  storyBeat?: string; startState?: string; action?: string; endState?: string; continuityNotes?: string;
  storyBible?: H3NodeData["storyBible"];
};
export type AssistantProposal = {
  shotId: string; script: string; videoPrompt: string; camera: string; transition: string;
  storyBeat: string; action: string; endState: string; source: "qwen" | "rules"; reason?: string;
};
type ShotNode = { type?: string; data: H3NodeData };

const clearTailFrameCandidate = (data: H3NodeData) => {
  data.tailFrameCandidateUrl = undefined;
  data.tailFrameCandidateName = undefined;
  data.tailFrameCandidateFromShotId = undefined;
  data.tailFrameCandidateFromShotNumber = undefined;
  data.tailFrameCandidateCreatedAt = undefined;
  data.tailFrameCandidateError = undefined;
};

/** 当前镜头输出变化后，旧尾帧不能继续代表新选片；已锁定到后镜的首帧快照保持不变。 */
export function invalidateShotTailFrame(nodes: ShotNode[], shotId: string, reason: string) {
  for (const node of nodes) {
    if (node.type !== "videoGeneration") continue;
    if (node.data.shotId === shotId) {
      node.data.tailFrameUrl = undefined;
      node.data.tailFrameCreatedAt = undefined;
      node.data.tailFrameSourceUrl = undefined;
      node.data.tailFrameError = reason;
    }
    if (node.data.continuityFrom === shotId || node.data.tailFrameCandidateFromShotId === shotId) {
      clearTailFrameCandidate(node.data);
    }
  }
}

export function selectShotVideoVersion(nodes: ShotNode[], shotId: string, versionId: string) {
  const node = nodes.find((item) => item.type === "videoGeneration" && item.data.shotId === shotId);
  const version = node?.data.videoVersions?.find((item) => item.id === versionId);
  if (!node || !version) return false;
  Object.assign(node.data, {
    selectedVideoVersionId: version.id,
    url: version.url,
    promptId: version.promptId,
    status: "done" as const,
    message: "已选择此视频版本作为最终镜头",
  });
  invalidateShotTailFrame(nodes, shotId, "选片已变化，重新输出后会更新尾帧候选；已锁定的首帧保持不变");
  return true;
}

export function effectiveShotPrompt(data: H3NodeData) {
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

/** 只在用户确认时调用；按显式承接关系更新后续镜头，和成片排序无关。 */
export function applyShotProposal(nodes: ShotNode[], selectedShotId: string, proposal: AssistantProposal) {
  if (proposal.shotId !== selectedShotId) throw new Error("选中的镜头已变化，请重新生成建议");
  const linked = nodes.filter((node) => ["storyboardShot", "videoGeneration"].includes(node.type || "") && node.data.shotId === proposal.shotId);
  if (!linked.some((node) => node.type === "videoGeneration")) throw new Error("对应的视频节点不存在");
  for (const node of linked) {
    Object.assign(node.data, { script: proposal.script, videoPrompt: proposal.videoPrompt, prompt: proposal.videoPrompt,
      camera: proposal.camera, transition: proposal.transition, storyBeat: proposal.storyBeat, action: proposal.action,
      endState: proposal.endState, promptSyncStatus: "synced" });
    if (node.type === "storyboardShot") node.data.text = proposal.script;
    node.data.effectiveVideoPrompt = effectiveShotPrompt(node.data);
  }
  const byShot = new Map<string, ShotNode[]>();
  for (const node of nodes) {
    if (!["storyboardShot", "videoGeneration"].includes(node.type || "") || !node.data.shotId) continue;
    byShot.set(node.data.shotId, [...(byShot.get(node.data.shotId) ?? []), node]);
  }
  const queue = [proposal.shotId];
  const visited = new Set(queue);
  while (queue.length) {
    const parentId = queue.shift()!;
    const parent = byShot.get(parentId)?.find((node) => node.type === "videoGeneration")
      ?? byShot.get(parentId)?.[0];
    const childIds = new Set(nodes.filter((node) => ["storyboardShot", "videoGeneration"].includes(node.type || "")
      && node.data.continuityFrom === parentId && node.data.shotId && !visited.has(node.data.shotId)).map((node) => node.data.shotId!));
    for (const childId of childIds) {
      const startState = parent?.data.endState || "";
      const continuityNotes = "必须从上一镜头结束状态直接开始：" + startState;
      for (const child of byShot.get(childId) ?? []) {
        child.data.startState = startState;
        child.data.continuityNotes = continuityNotes;
        child.data.effectiveVideoPrompt = effectiveShotPrompt(child.data);
      }
      visited.add(childId);
      queue.push(childId);
    }
  }
}

export function selectedClipDuration(data: H3NodeData) {
  const selected = data.videoVersions?.find((version) => version.id === data.selectedVideoVersionId)
    ?? data.videoVersions?.find((version) => version.url === data.url);
  const value = Number(selected?.params.duration ?? data.params?.duration ?? data.modelDuration ?? 5);
  return Number.isFinite(value) && value > 0 ? value : 5;
}
