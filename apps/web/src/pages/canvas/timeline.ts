import type {H3NodeData} from "./nodeSpecs";
import {effectiveShotPrompt, selectedClipDuration} from "./shotEditing";
import {maxDurationPadding} from '@h3-video/shared/videoDuration';

type ShotNode = { type?: string; data: H3NodeData };

export function timelineShots(nodes: ShotNode[], order?: string[], fps = 24) {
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
        const selectedVersion = node.data.videoVersions?.find(version => version.id === node.data.selectedVideoVersionId)
            ?? node.data.videoVersions?.find(version => version.url === node.data.url);
        const metadata = selectedVersion?.metadata || (!selectedVersion ? node.data.mediaMetadata : undefined);
        const actual = metadata?.status === 'ready' && Number.isFinite(metadata.duration) && metadata.duration! > 0 ? metadata.duration : undefined;
        const generated = Number(selectedVersion?.params.duration ?? node.data.params?.duration ?? node.data.modelDuration ?? 5);
        const rate = Number.isFinite(fps) && fps >= 12 && fps <= 60 ? fps : 24;
        const exportDuration = Math.max(1, Math.round(duration * rate)) / rate;
        return {
            shotId: node.data.shotId!,
            title: script?.data.label || node.data.label,
            duration,
            available,
            generated,
            url: node.data.url,
            version: versionIndex >= 0 ? "V" + (versionIndex + 1) : node.data.url ? "当前结果" : "待生成",
            actual,
            transition: node.data.transition || "",
            error: !Number.isFinite(duration) || duration < 0.1 || duration > 15
                ? "保留时长须在 0.1–15 秒之间" : node.data.url
                    ? actual !== undefined && exportDuration > actual + maxDurationPadding + 0.000001 ? "保留时长超过可用视频的 " + actual + " 秒；可缩短本镜、调整相邻镜头或重新生成" : ""
                    : duration > generated ? "保留时长超过模型生成档位，请提高档位或缩短时长" : ""
        };
    });
}

export function updateTimelineShot(nodes: ShotNode[], shotId: string, patch: {
    duration?: number;
    transition?: string
}) {
    for (const node of nodes) {
        if (!["storyboardShot", "videoGeneration"].includes(node.type || "") || node.data.shotId !== shotId) continue;
        if (patch.duration !== undefined) {
            node.data.targetDuration = patch.duration;
            node.data.duration = patch.duration;
            node.data.durationSource = "user";
        }
        if (patch.transition !== undefined) {
            node.data.transition = patch.transition;
            node.data.effectiveVideoPrompt = effectiveShotPrompt(node.data);
        }
    }
}
