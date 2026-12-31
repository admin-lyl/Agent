import type {VideoRework} from '@h3-video/shared/videoRework';
import type {H3NodeData} from './nodeSpecs';

function sameSource(a: string | undefined, b: string) {
    if (!a) return false;
    try {
        return decodeURIComponent(a.replace(/\+/g, '%20')) === decodeURIComponent(b.replace(/\+/g, '%20'));
    } catch {
        return a === b;
    }
}

/** Add review results to history without changing the current take or any dependent node. */
export function syncVideoReworks(nodes: Array<{
    id: string;
    type?: string;
    data: H3NodeData
}>, requests: VideoRework[]) {
    for (const node of nodes) {
        if (node.type !== 'videoGeneration') continue;
        const items = requests.filter(item => item.nodeId === node.id);
        const running = items.some(item => !['succeeded', 'failed', 'cancelled', 'detached', 'submission_unknown'].includes(item.status));
        if (running || node.data.reviewReworkRunning !== undefined) node.data.reviewReworkRunning = running;
        const active = items.find(item => !['succeeded', 'failed', 'cancelled', 'detached', 'submission_unknown'].includes(item.status));
        const latest = active || items[0];
        node.data.reworkStatus = latest?.status;
        node.data.reworkTiming = latest ? {
            runStartedAt: latest.runStartedAt,
            elapsedMs: latest.elapsedMs,
            finishedAt: latest.finishedAt
        } : undefined;
        for (const item of [...items].reverse()) {
            if (!item.version) continue;
            const versions = [...(node.data.videoVersions || [])];
            let changed = false;
            if (!versions.some(version => sameSource(version.url, item.sourceVersion.url))) {
                versions.push(item.sourceVersion);
                changed = true;
            }
            if (!node.data.selectedVideoVersionId) node.data.selectedVideoVersionId = versions.find(version => sameSource(node.data.url, version.url))?.id;
            const index = versions.findIndex(version => version.id === item.version!.id);
            if (index < 0) {
                versions.push(item.version);
                changed = true;
            } else if (JSON.stringify(versions[index]) !== JSON.stringify(item.version)) {
                versions[index] = item.version;
                changed = true;
            }
            if (changed) node.data.videoVersions = versions;
        }
    }
}
