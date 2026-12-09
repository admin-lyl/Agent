import { markRaw } from "vue";
import type { NodeTypesObject } from "@vue-flow/core";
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
  text: markRaw(textNode),
  storyboardShot: markRaw(storyboardShotNode),
  image: markRaw(imageNode),
  video: markRaw(videoNode),
  imageGeneration: markRaw(imageGenerationNode),
  videoGeneration: markRaw(videoGenerationNode),
  videoMerge: markRaw(videoMergeNode),
  unknown: markRaw(unknownNode),
  canvasGroup: markRaw(groupNode),
} as unknown as NodeTypesObject;

export default nodeTypes;
