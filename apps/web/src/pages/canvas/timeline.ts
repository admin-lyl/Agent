import type { H3NodeData } from "./nodeSpecs";
import { effectiveShotPrompt, selectedClipDuration } from "./shotEditing";
type ShotNode = { type?: string; data: H3NodeData };

export function timelineShots(nodes: ShotNode[], order?: string[]) {
  const videos = nodes.filter((node) => node.type === "videoGeneration" && node.data.shotId);
  const ids = videos.map((node) => node.data.shotId!);
  const valid = order?.length === ids.length && new Set(order).size === ids.length && order.every((id) => ids.includes(id));
  const sorted = valid ? order!.map((id) => videos.find((node) => node.data.shotId === id)!)
    : [...videos].sort((a, b) => Number(a.data.shotNumber || 0) - Number(b.data.shotNumber || 0));
  return sorted.map((node) => {
    const script = nodes.find((item) => item.type === "storyboardShot" && item.data.shotId === node.data.shotId);
    const duration = Number(node.data.targetDuration ?? node.data.duration ?? 5);
    const available = selectedClipDuration(node.data);
    const versionIndex = node.data.videoVersions?.findIndex((version) => version.id === node.data.selectedVideoVersionId) ?? -1;
    return { shotId: node.data.shotId!, title: script?.data.label || node.data.label, duration, available,
      version: versionIndex >= 0 ? "V" + (versionIndex + 1) : node.data.url ? "当前结果" : "待生成",
      transition: node.data.transition || "", error: !Number.isFinite(duration) || duration < 0.1 || duration > 15
        ? "保留时长须在 0.1–15 秒之间" : duration > available ? "保留时长超过可用视频的 " + available + " 秒" : "" };
  });
}

export function updateTimelineShot(nodes: ShotNode[], shotId: string, patch: { duration?: number; transition?: string }) {
  for (const node of nodes) {
    if (!["storyboardShot", "videoGeneration"].includes(node.type || "") || node.data.shotId !== shotId) continue;
    if (patch.duration !== undefined) { node.data.targetDuration = patch.duration; node.data.duration = patch.duration; node.data.durationSource = "user"; }
    if (patch.transition !== undefined) { node.data.transition = patch.transition; node.data.effectiveVideoPrompt = effectiveShotPrompt(node.data); }
  }
}
