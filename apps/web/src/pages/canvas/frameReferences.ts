import type {H3NodeData} from "./nodeSpecs";

export type FrameReferenceSource = {
    type: "imageNode" | "tailFrame";
    url: string;
    name: string;
    nodeId?: string;
    shotId?: string;
};

export type FrameReferenceHealth = "none" | "locked" | "changed" | "missing" | "legacy";

function clean(value: unknown) {
    return typeof value === "string" ? value.trim() : "";
}

/**
 * referenceImageUrl 始终是实际提交给模型的不可变项目快照；来源字段只用于追踪和变更检测。
 */
export function lockFrameReference(data: H3NodeData, snapshotUrl: string, source: FrameReferenceSource, lockedAt = Date.now()) {
    data.referenceImageUrl = snapshotUrl;
    data.referenceImageName = source.name;
    data.referenceSourceType = source.type;
    data.referenceImageSourceUrl = source.url;
    data.referenceImageSourceName = source.name;
    data.referenceImageSourceNodeId = source.type === "imageNode" ? source.nodeId : undefined;
    data.referenceImageSourceShotId = source.type === "tailFrame" ? source.shotId : undefined;
    data.referenceImageLockedAt = lockedAt;
    data.visualContinuity = source.type === "tailFrame" ? "tailFrame" : "reference";
}

export function clearFrameReference(data: H3NodeData) {
    data.referenceImageUrl = undefined;
    data.referenceImageName = undefined;
    data.referenceSourceType = undefined;
    data.referenceImageSourceUrl = undefined;
    data.referenceImageSourceName = undefined;
    data.referenceImageSourceNodeId = undefined;
    data.referenceImageSourceShotId = undefined;
    data.referenceImageLockedAt = undefined;
    data.visualContinuity = "text";
}

/** 旧画布没有来源字段；迁移只补元数据，不替换或重新下载用户原有参考。 */
export function migrateLegacyFrameReference(data: H3NodeData, connected?: FrameReferenceSource, lockedAt = Date.now()) {
    const lockedUrl = clean(data.referenceImageUrl);
    if (!lockedUrl || data.referenceSourceType) return false;
    if (connected?.type === "imageNode" && clean(connected.url) === lockedUrl) {
        data.referenceSourceType = "imageNode";
        data.referenceImageSourceNodeId = connected.nodeId;
        data.referenceImageSourceUrl = connected.url;
        data.referenceImageSourceName = connected.name;
        data.visualContinuity = "reference";
    } else {
        data.referenceSourceType = "legacy";
        data.referenceImageSourceUrl = lockedUrl;
        data.referenceImageSourceName = data.referenceImageName;
        data.visualContinuity = data.visualContinuity === "tailFrame" ? "tailFrame" : "reference";
    }
    data.referenceImageLockedAt ??= lockedAt;
    return true;
}

export function frameReferenceHealth(data: H3NodeData, currentSource?: FrameReferenceSource): FrameReferenceHealth {
    if (!clean(data.referenceImageUrl)) return "none";
    if (!data.referenceSourceType || data.referenceSourceType === "legacy") return "legacy";
    if (!currentSource || currentSource.type !== data.referenceSourceType) return "missing";
    if (data.referenceSourceType === "imageNode" && currentSource.nodeId !== data.referenceImageSourceNodeId) return "changed";
    if (data.referenceSourceType === "tailFrame" && currentSource.shotId !== data.referenceImageSourceShotId) return "changed";
    return clean(currentSource.url) === clean(data.referenceImageSourceUrl) ? "locked" : "changed";
}
