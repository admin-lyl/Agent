/** SiliconFlow /images/generations accepts ordered { url } references in JSON.
 * https://docs.siliconflow.cn/docs/api/images-generations-post
 * Keep these limits model-specific; an image route alone does not imply editing.
 */
export function siliconFlowImageProfile(modelKey: string) {
    switch (modelKey.toLowerCase()) {
        case 'qwen/qwen-image-edit-2509':
            return {referenceLimit: 3, requiresReference: true, sizeFromReference: true};
        case 'qwen/qwen-image-edit':
            return {referenceLimit: 1, requiresReference: true, sizeFromReference: true};
        case 'kwai-kolors/kolors':
            return {referenceLimit: 1, requiresReference: false, sizeFromReference: false};
        default:
            return {referenceLimit: 0, requiresReference: false, sizeFromReference: false};
    }
}
