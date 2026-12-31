import type {ProductionState} from "../../api/workspace";
import type {H3NodeData} from "./nodeSpecs";

export const productionIsWorking = (state: Pick<ProductionState, "status"> | null) =>
    !!state && ["queued", "generating", "checking", "merging", "stopping"].includes(state.status);

export function syncProductionNodes(nodes: Array<{
    id?: string;
    type?: string;
    data: H3NodeData
}>, state: ProductionState | null, lastAppliedAt: number) {
    const working = productionIsWorking(state);
    const scope = state?.canvasScope;
    const targets = scope ? nodes.filter((node) =>
        node.type === "videoGeneration" && !!node.data.shotId && scope.shotIds.includes(node.data.shotId)
        || node.type === "videoMerge" && node.id === scope.mergeNodeId) : nodes;
    const videoNodes = targets.filter((node) => node.type === "videoGeneration" && node.data.shotId);
    const wasManaged = new Map(videoNodes
        .map((node) => [node.data.shotId!, node.data.productionManaged === true]));
    for (const node of targets) if (node.type === "videoGeneration") node.data.productionManaged = working;
    if (!state || !working && state.updatedAt <= lastAppliedAt) return lastAppliedAt;

    // 第一遍先解析所有镜头的最终选片，避免子节点排在父节点前时读取到父节点旧 URL。
    const resolved = new Map<string, {
        shot: ProductionState["shots"][number];
        versions: NonNullable<H3NodeData["videoVersions"]>;
        selectedVersionId?: string;
        outputUrl?: string;
    }>();
    for (const node of videoNodes) {
        const shot = state.shots.find((item) => item.id === node.data.shotId);
        if (!shot) continue;
        const versions = [...(node.data.videoVersions ?? [])];
        for (const version of shot.versions ?? []) {
            const index = versions.findIndex((item) => item.id === version.id);
            if (index >= 0) versions[index] = version; else versions.push(version);
        }
        // 终态下用户可能刚在本地选了另一个版本；只有从运行态转为终态时才接受服务端的新选片。
        const localSelection = !working && !wasManaged.get(node.data.shotId!) && node.data.status === "done"
        && versions.some((item) => item.id === node.data.selectedVideoVersionId)
            ? node.data.selectedVideoVersionId : undefined;
        const selectedVersionId = localSelection ?? shot.selectedVersionId;
        const selectedUrl = versions.find((item) => item.id === selectedVersionId)?.url;
        resolved.set(node.data.shotId!, {shot, versions, selectedVersionId, outputUrl: selectedUrl ?? shot.url});
    }

    // 第二遍应用节点状态及依赖候选；此时任何画布顺序都使用同一批最终选片。
    for (const node of targets) {
        if (node.type === "videoMerge") {
            Object.assign(node.data, {
                status: state.merge.status === "pending" ? "idle" : state.merge.status,
                url: state.merge.output, message: state.merge.error || state.stage, progress: state.progress,
                deliveryOutput: state.agentOutput, productionUpdatedAt: state.updatedAt
            });
        }
        if (node.type !== "videoGeneration" || !node.data.shotId) continue;
        const current = resolved.get(node.data.shotId);
        if (!current) continue;
        const {shot, versions, selectedVersionId, outputUrl} = current;
        const tailFrameValid = !!shot.tailFrameUrl && shot.tailFrameSourceUrl === outputUrl;
        const previous = resolved.get(node.data.continuityFrom ?? shot.continuityFrom ?? "");
        const candidateValid = !!previous?.shot.tailFrameUrl && previous.shot.tailFrameSourceUrl === previous.outputUrl;
        Object.assign(node.data, {
            status: shot.status === "pending" ? "idle" : shot.status,
            promptId: shot.promptId,
            url: outputUrl,
            videoVersions: versions,
            selectedVideoVersionId: selectedVersionId,
            jobTiming: shot.jobTiming,
            productionUpdatedAt: state.updatedAt,
            mediaMetadata: versions.find(version => version.id === selectedVersionId)?.metadata ?? (outputUrl === shot.url ? shot.metadata : undefined),
            firstFrameInfo: versions.find(version => version.id === selectedVersionId)?.firstFrameInfo ?? (outputUrl === shot.url ? shot.firstFrameInfo : undefined),
            deliveryOutput: state.agentOutput,
            tailFrameUrl: tailFrameValid ? shot.tailFrameUrl : undefined,
            tailFrameCreatedAt: tailFrameValid ? shot.tailFrameCreatedAt : undefined,
            tailFrameSourceUrl: tailFrameValid ? shot.tailFrameSourceUrl : undefined,
            tailFrameError: tailFrameValid ? shot.tailFrameError : outputUrl ? "选片已变化，重新输出后会更新尾帧候选" : shot.tailFrameError,
            tailFrameCandidateUrl: candidateValid ? previous?.shot.tailFrameUrl : undefined,
            tailFrameCandidateName: candidateValid ? `镜头 ${previous!.shot.number} 尾帧候选` : undefined,
            tailFrameCandidateFromShotId: candidateValid ? previous?.shot.id : undefined,
            tailFrameCandidateFromShotNumber: candidateValid ? previous?.shot.number : undefined,
            tailFrameCandidateCreatedAt: candidateValid ? previous?.shot.tailFrameCreatedAt : undefined,
            tailFrameCandidateError: candidateValid ? previous?.shot.tailFrameError : undefined,
            message: shot.error || (shot.status === "done" ? "后台生成完成" : state.stage)
        });
    }
    return state.updatedAt;
}
