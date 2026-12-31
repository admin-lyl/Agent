import {markRaw, defineComponent, h, type Component} from "vue";
import agentCard from "./agent/agentCard.vue";
import type {NodeType} from "./nodeSpecs";

const dispatch = (type: NodeType, original: Component) => markRaw(defineComponent({
    inheritAttrs: false,
    setup(_, {attrs}) {
        return () => (attrs.data as any)?.agentKind ? h(agentCard, {
            ...attrs,
            nodeType: type
        } as any) : h(original, attrs);
    }
}));
import type {NodeTypesObject} from "@vue-flow/core";
import audioNode from "./nodes/audioNode.vue";
import fileNode from "./nodes/fileNode.vue";
import frameAnalysisNode from "./nodes/frameAnalysisNode.vue";
import groupNode from "./nodes/groupNode.vue";
import imageGenerationNode from "./nodes/imageGenerationNode.vue";
import imageNode from "./nodes/imageNode.vue";
import textNode from "./nodes/textNode.vue";
import storyboardShotNode from "./nodes/storyboardShotNode.vue";
import unknownNode from "./nodes/unknownNode.vue";
import videoGenerationNode from "./nodes/videoGenerationNode.vue";
import videoNode from "./nodes/videoNode.vue";
import videoMergeNode from "./nodes/videoMergeNode.vue";

/** Vue Flow 的节点类型表，与 nodeSpecs 的键一一对应。 */
export const nodeTypes = {
    text: dispatch('text', textNode),
    storyboardShot: dispatch('storyboardShot', storyboardShotNode),
    image: dispatch('image', imageNode),
    video: markRaw(videoNode),
    audio: markRaw(audioNode),
    file: markRaw(fileNode),
    frameAnalysis: markRaw(frameAnalysisNode),
    imageGeneration: dispatch('imageGeneration', imageGenerationNode),
    videoGeneration: dispatch('videoGeneration', videoGenerationNode),
    videoMerge: dispatch('videoMerge', videoMergeNode),
    unknown: markRaw(unknownNode),
    canvasGroup: markRaw(groupNode),
} as unknown as NodeTypesObject;

export default nodeTypes;
