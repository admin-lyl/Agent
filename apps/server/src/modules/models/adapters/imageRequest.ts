import type {MediaAdapterContext, PreparedImageSubmission} from './types';
import type {ImageRequestInfo} from '@h3-video/shared/imageResults';
import {modelError} from '../modelStore';
import {modelRequest} from '../modelText';
import {siliconFlowReference} from './references';
import {imageResultRows} from './outputs';

/** Shared JSON generation transport; OpenAI edits use ordered multipart files. */
export async function prepareCompatibleImage(context: MediaAdapterContext): Promise<PreparedImageSubmission> {
    const {model, input, effectiveInput, readReference} = context;
    const params = effectiveInput.params;
    let body: any = model.route.adapterType === "siliconflow-image"
        ? {
            model: model.model.modelKey,
            prompt: input.prompt, ...(params.size ? {image_size: params.size} : {}),
            num_inference_steps: Number(params.steps || model.route.params.steps || 20), ...(params.seed !== undefined ? {seed: Number(params.seed)} : {})
        }
        : {
            model: model.model.modelKey,
            prompt: input.prompt,
            n: params.count,
            size: params.size, ...(/^gpt-image/i.test(model.model.modelKey) ? {
                background: params.background,
                output_format: "png"
            } : {response_format: "b64_json"})
        };
    if (model.route.adapterType === 'siliconflow-image' && input.images?.length) {
        body.images = await Promise.all(input.images.map(async reference => {
            const file = await readReference(reference);
            return {url: siliconFlowReference(file.content, '云端参考图').url};
        }));
    }
    const parameterKeys = new Set(["model", "n", "batch_size", "size", "image_size", "num_inference_steps", "guidance_scale", "seed", "background", "output_format", "response_format"]);
    const imageRequest: ImageRequestInfo = {
        adapterType: model.route.adapterType,
        endpoint: model.route.adapterType === 'openai-images' && input.images?.length ? 'images/edits' : "images/generations",
        submittedAt: Date.now(),
        parameters: Object.fromEntries(Object.entries(body).filter((entry): entry is [string, string | number] => parameterKeys.has(entry[0]) && (typeof entry[1] === "string" || typeof entry[1] === "number"))),
    };
    if (model.route.adapterType === 'openai-images' && input.images?.length) {
        const form = new FormData();
        for (const [key, value] of Object.entries(body)) form.append(key, String(value));
        for (const reference of input.images) {
            const file = await readReference(reference);
            const encoded = siliconFlowReference(file.content);
            form.append('image[]', new Blob([new Uint8Array(file.content)], {type: encoded.url.slice(5, encoded.url.indexOf(';'))}), file.name);
        }
        if (input.mask) {
            const mask = await readReference(input.mask);
            if (!mask.content.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) throw modelError('MASK_INVALID', '编辑蒙版必须为带透明区域的 PNG 图片');
            form.append('mask', new Blob([new Uint8Array(mask.content)], {type: 'image/png'}), 'mask.png');
        }
        body = form;
    }

    return {kind: 'image', imageRequest, async execute(beforeDispatch) {
        beforeDispatch();
        const result = await modelRequest(model, imageRequest.endpoint, body);
        if (!imageResultRows(result).length) throw modelError('OUTPUT_MISSING', '图片服务未返回可保存的图片', 502);
        return result;
    }};
}
