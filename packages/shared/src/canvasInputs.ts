import {validatePromptImages} from './promptImageReferences';
import {siliconFlowImageProfile} from './siliconflowImages';
import {isInputEdge} from './canvasContract';

/** Canvas connections describe live inputs. Jobs store an immutable copy at submission. */
export type InputNode = { id: string; type?: string; data?: object };
export type InputEdge = {
    source: string;
    target: string;
    sourceHandle?: string | null;
    targetHandle?: string | null;
    data?: { kind?: string; relation?: 'input' | 'derived' | string }
};
export type CanvasInput = {
    key: string;
    sourceId: string;
    sourceHandle: string;
    kind: 'image' | 'text';
    name: string;
    url?: string;
    text?: string;
    fixed?: boolean
};
export type ImageReference = { url: string; name?: string; sourceNodeId?: string };

const string = (value: unknown) => typeof value === 'string' ? value.trim() : '';

/** Only ready image/text outputs can be reused by the one-click creation actions. */
export function reusableInputKind(node: InputNode | undefined): 'image' | 'text' | undefined {
    const data = (node?.data || {}) as Record<string, unknown>;
    if (['image', 'imageGeneration'].includes(node?.type || '') && string(data.url)) return 'image';
    if (['text', 'storyboardShot'].includes(node?.type || '') && string(node?.type === 'storyboardShot' ? data.script ?? data.text : data.text)) return 'text';
}

export function canvasInputs(nodes: InputNode[], edges: InputEdge[], targetId: string): CanvasInput[] {
    const target = nodes.find(node => node.id === targetId);
    const data = (target?.data || {}) as Record<string, any>;
    const fixed = data.referenceMode === 'fixed' || (data.referenceMode !== 'live' && !!data.referenceImageUrl);
    const inputs: CanvasInput[] = [];
    for (const edge of edges) {
        if (edge.target !== targetId || !isInputEdge(edge)) continue;
        const kind = edge.targetHandle === 'prompt' ? 'text' : ['image', 'reference'].includes(edge.targetHandle || '') ? 'image' : undefined;
        if (!kind || (kind === 'image' && fixed)) continue;
        const source = nodes.find(node => node.id === edge.source);
        const sourceData = (source?.data || {}) as Record<string, any>;
        const sourceHandle = edge.sourceHandle || kind;
        const key = JSON.stringify([edge.source, sourceHandle]);
        if (inputs.some(input => input.key === key)) continue;
        const compatible = kind === 'image' ? ['image', 'imageGeneration'].includes(source?.type || '') : ['text', 'storyboardShot'].includes(source?.type || '');
        inputs.push({
            key,
            sourceId: edge.source,
            sourceHandle,
            kind,
            name: string(sourceData.mediaName || sourceData.label) || '引用素材',
            ...(kind === 'image' ? {url: compatible ? string(sourceData.url) : ''} : {text: compatible ? string(source?.type === 'storyboardShot' ? sourceData.script ?? sourceData.text : sourceData.text) : ''})
        });
    }
    if (fixed && data.referenceImageUrl) inputs.push({
        key: 'fixed', sourceId: string(data.referenceImageSourceNodeId), sourceHandle: 'image', kind: 'image',
        name: string(data.referenceImageName) || '固定参考图', url: string(data.referenceImageUrl), fixed: true
    });
    const order: string[] = Array.isArray(data.referenceOrder) ? data.referenceOrder : [];
    return inputs.sort((a, b) => (order.includes(a.key) ? order.indexOf(a.key) : order.length) - (order.includes(b.key) ? order.indexOf(b.key) : order.length));
}

export function generationInputs(nodes: InputNode[], edges: InputEdge[], targetId: string, prompt: string) {
    const inputs = canvasInputs(nodes, edges, targetId);
    const missing = inputs.find(input => !(input.kind === 'image' ? input.url : input.text));
    if (missing) throw new Error(`引用「${missing.name}」暂无内容，请先补充素材或断开连接`);
    const edit = (nodes.find(node => node.id === targetId)?.data as Record<string, any> | undefined)?.imageEdit;
    const images = inputs.filter(input => input.kind === 'image').map(input => ({
        url: input.url!,
        name: input.name,
        sourceNodeId: input.sourceId
    }));
    if (edit && (images.length !== 1 || images[0]?.url !== edit.sourceUrl || !edit.maskUrl)) throw new Error('局部编辑的原图已变化，请重新选择编辑区域后生成');
    validatePromptImages(prompt, images.length);
    const combinedPrompt = [prompt.trim(), ...inputs.filter(input => input.kind === 'text').map(input => `参考文本「${input.name}」：\n${input.text}`)].filter(Boolean).join('\n\n');
    if (combinedPrompt.length > 12_000) throw new Error('合并后的提示词超过 12000 字符，请精简文本输入');
    return {
        prompt: combinedPrompt, images,
        mask: edit ? {url: String(edit.maskUrl), name: 'edit-mask.png'} : undefined,
    };
}

export type VideoInputCapability = {
    firstFrame: boolean;
    lastFrame: boolean;
    referenceImages: false;
    description: string
};

/** Route settings may restrict an implemented contract, never add a new input protocol. */
export function videoInputCapability(adapter: string, params: Record<string, unknown> = {}): VideoInputCapability {
    const firstFrame = ['siliconflow-video', 'comfyui-h3-video'].includes(adapter) && params.firstFrame !== false;
    const lastFrame = firstFrame && params.lastFrame !== false;
    const summary = firstFrame
        ? `支持文字、首帧${lastFrame ? '和尾帧' : '，不支持尾帧'}；不支持直接传入角色多视图。人物、造型与视图需先参与分镜图生成，再通过分镜图间接参与视频。`
        : '当前接入仅支持文字生成视频，不接收首帧、尾帧或角色多视图。';
    const description = summary + (adapter === 'comfyui-h3-video' && lastFrame ? ' 本地尾帧还需当前 H3 节点支持；旧节点会在提交前拒绝。' : '');
    return {firstFrame, lastFrame, referenceImages: false, description};
}

export function referenceLimit(adapter: string, modelKey: string, task: 'image' | 'video', params: Record<string, unknown> = {}) {
    if (task === 'video') {
        const capability = videoInputCapability(adapter, params);
        return Number(capability.firstFrame) + Number(capability.lastFrame);
    }
    if (adapter === 'siliconflow-image') return siliconFlowImageProfile(modelKey).referenceLimit;
    return adapter === 'openai-images' && /^gpt-image/i.test(modelKey) ? 16 : adapter === 'comfyui-checkpoint-image' ? 1 : 0;
}

export function referenceError(adapter: string, modelKey: string, task: 'image' | 'video', count: number, params: Record<string, unknown> = {}) {
    const limit = referenceLimit(adapter, modelKey, task, params);
    if (task === 'image' && adapter === 'siliconflow-image' && siliconFlowImageProfile(modelKey).requiresReference && !count) return '当前图片编辑模型需要至少 1 张参考图；纯文字生成请选择 Qwen/Qwen-Image';
    if (count > limit) return limit ? `当前模型最多支持 ${limit} 张${task === 'video' ? '首尾帧' : '参考图'}，已连接 ${count} 张，请调整引用或更换模型` : '当前模型仅支持文字生成，无法使用参考图，请更换支持图片输入的模型';
    return '';
}
