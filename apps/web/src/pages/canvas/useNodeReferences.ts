import {computed} from 'vue';
import {useVueFlow} from '@vue-flow/core';
import {canvasInputs, type CanvasInput} from '@h3-video/shared/canvasInputs';
import type {H3NodeData} from './nodeSpecs';

/** Connected inputs of one node; reference identity is source node id + source port id. */
export function useNodeReferences(id: () => string) {
    const flow = useVueFlow();
    const items = computed(() => canvasInputs(flow.getNodes.value, flow.getEdges.value, id()));
    const images = computed(() => items.value.filter(item => item.kind === 'image'));
    const texts = computed(() => items.value.filter(item => item.kind === 'text'));

    function imageRole(item: CanvasInput) {
        return images.value.indexOf(item) === 0 ? '首帧' : '尾帧';
    }

    function setOrder(keys: string[]) {
        const node = flow.findNode(id());
        if (!node) return;
        flow.updateNodeData(id(), {referenceOrder: keys});
    }

    function move(key: string, index: number) {
        const order = items.value.map(item => item.key);
        const from = order.indexOf(key);
        if (from < 0 || index < 0 || index >= items.value.length || from === index) return;
        order.splice(from, 1);
        order.splice(index, 0, key);
        setOrder(order);
    }

    function locate(item: CanvasInput) {
        flow.fitView({nodes: [item.sourceId], padding: 0.6, maxZoom: 1, duration: 200});
    }

    function pruneOrder(removedKey: string) {
        const node = flow.findNode(id());
        const order = (node?.data as H3NodeData | undefined)?.referenceOrder;
        if (Array.isArray(order) && order.includes(removedKey)) setOrder(order.filter(key => key !== removedKey));
    }

    /** Remove a connected reference (or the locked fixed reference) and its ordering entry together. */
    function remove(item: CanvasInput, data: H3NodeData) {
        if (item.fixed) {
            data.referenceImageUrl = undefined;
            data.referenceMode = 'live';
            pruneOrder('fixed');
            return;
        }
        flow.removeEdges(flow.getEdges.value.filter(edge => edge.target === id() && edge.source === item.sourceId
            && (edge.sourceHandle || item.kind) === item.sourceHandle));
        pruneOrder(item.key);
    }

    function toggleFixed(data: H3NodeData) {
        const fixed = data.referenceMode === 'fixed' || (data.referenceMode !== 'live' && !!data.referenceImageUrl);
        data.referenceMode = fixed ? 'live' : 'fixed';
    }

    return {flow, items, images, texts, imageRole, setOrder, move, locate, remove, toggleFixed};
}
