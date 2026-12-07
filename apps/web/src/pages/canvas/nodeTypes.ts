import { markRaw } from "vue";
import type { NodeTypesObject } from "@vue-flow/core";
import groupNode from "./nodes/groupNode.vue";
import imageGenerationNode from "./nodes/imageGenerationNode.vue";
import imageNode from "./nodes/imageNode.vue";
import textNode from "./nodes/textNode.vue";
import unknownNode from "./nodes/unknownNode.vue";
import videoGenerationNode from "./nodes/videoGenerationNode.vue";
import videoNode from "./nodes/videoNode.vue";

/** Vue Flow 的节点类型表，与 nodeSpecs 的键一一对应。 */
export const nodeTypes = {
  text: markRaw(textNode),
  image: markRaw(imageNode),
  video: markRaw(videoNode),
  imageGeneration: markRaw(imageGenerationNode),
  videoGeneration: markRaw(videoGenerationNode),
  unknown: markRaw(unknownNode),
  canvasGroup: markRaw(groupNode),
} as unknown as NodeTypesObject;

export default nodeTypes;
