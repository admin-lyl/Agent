import {customImageJsonAdapter, modelError, type ResolvedModel} from '../modelStore';
import type {MediaAdapter, MediaAdapterContext} from './types';
import {prepareComfyImage, prepareComfyVideo, pollComfyImage, pollComfyVideo, cancelComfyVideo} from './comfyui';
import {prepareCustomImage} from './customImage';
import {prepareCompatibleImage} from './imageRequest';
import {prepareSiliconVideo, pollSiliconVideo} from './siliconflow';
import {prepareH3Public, pollH3Public} from './h3Public';

const adapters: Record<string, MediaAdapter> = {
    'comfyui-h3-video': {prepare: prepareComfyVideo, poll: pollComfyVideo, cancel: cancelComfyVideo},
    'comfyui-checkpoint-image': {prepare: prepareComfyImage, poll: pollComfyImage},
    'openai-images': {prepare: prepareCompatibleImage},
    'siliconflow-image': {prepare: prepareCompatibleImage},
    'siliconflow-video': {prepare: prepareSiliconVideo, poll: pollSiliconVideo},
    'h3-public-video': {prepare: prepareH3Public, poll: pollH3Public},
    [customImageJsonAdapter]: {prepare: prepareCustomImage}
};

export function mediaAdapter(model: ResolvedModel): MediaAdapter {
    const adapter = adapters[model.route.adapterType];
    if (!adapter) throw modelError('ADAPTER_NOT_IMPLEMENTED', '所选媒体适配器尚未实现', 409);
    return adapter;
}

export const prepareMediaSubmission = (context: MediaAdapterContext) => mediaAdapter(context.model).prepare(context);
