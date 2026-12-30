import {ref, type Ref} from 'vue';
import {getProduction, getVideoReworks, getControlledVideos, updateProduction, type ProductionState} from '../../api/workspace';
import {syncProductionNodes} from './productionSync';
import {syncVideoReworks} from './videoReworkSync';
import {syncControlledVideos} from '@h3-video/shared/generationTaskControls';
import type {CanvasNode} from './canvasModel';

type Options = {projectId: string; canvasId: string; nodes: Ref<CanvasNode[]>; loaded: Ref<boolean>; isAgentProject: () => boolean;
    api?: {production: typeof getProduction; reworks: typeof getVideoReworks; controlled: typeof getControlledVideos};};

export function useProductionCanvasSync(options: Options) {
    const api = options.api || {production: getProduction, reworks: getVideoReworks, controlled: getControlledVideos};
    const state = ref<ProductionState | null>(null);
    let appliedAt = 0, refreshing = false, disposed = false, timer: ReturnType<typeof setInterval> | undefined;
    let events: Pick<Window, 'addEventListener' | 'removeEventListener'> | undefined;
    async function refresh() {
        if (disposed || options.isAgentProject() || !options.loaded.value || refreshing) return;
        refreshing = true;
        try {
            const results = await Promise.allSettled([api.production(options.projectId), api.reworks(options.canvasId), api.controlled(options.canvasId)]);
            if (disposed) return;
            if (results[0].status === 'fulfilled') {
                const next = results[0].value; state.value = next?.canvasId === options.canvasId ? next : null;
                appliedAt = syncProductionNodes(options.nodes.value, state.value, appliedAt);
            }
            if (results[1].status === 'fulfilled') syncVideoReworks(options.nodes.value, results[1].value);
            if (results[2].status === 'fulfilled') syncControlledVideos(options.nodes.value, results[2].value);
        } catch { /* Retain current results during a temporary disconnect. */ } finally {refreshing = false;}
    }
    return {state, refresh, initializeWatermark() {appliedAt = Number(options.nodes.value.find(node => node.type === 'videoMerge')?.data.productionUpdatedAt) || 0;},
        async update(action: Parameters<typeof updateProduction>[1]['action'], shotId?: string) {
            const next = await updateProduction(options.projectId, {canvasId: options.canvasId, action, shotId});
            if (!disposed) {state.value = next; await refresh();}
        },
        start(target: Pick<Window, 'addEventListener' | 'removeEventListener'>) {
            if (disposed || timer) return; events = target;
            timer = setInterval(() => void refresh(), 3000); events.addEventListener('video-rework-changed', refresh);
        },
        dispose() {disposed = true; if (timer) clearInterval(timer); timer = undefined; events?.removeEventListener('video-rework-changed', refresh); events = undefined;}};
}
