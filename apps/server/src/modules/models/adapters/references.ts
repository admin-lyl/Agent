import {modelError} from '../modelStore';

// Encode the frozen project bytes only for transport; jobs continue to persist local references.
export function siliconFlowReference(content: Buffer, label = '云端首帧') {
    if (!content.length || content.length > 20 * 1024 * 1024) {
        throw modelError("REFERENCE_SIZE_INVALID", `${label}图片为空或超过应用的 20 MB 传输上限，请压缩图片后重试`, 413);
    }
    const mime = content.length >= 24 && content.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ? "image/png"
        : content.length >= 4 && content[0] === 0xff && content[1] === 0xd8 && content[2] === 0xff ? "image/jpeg"
            : content.length >= 12 && content.toString("ascii", 0, 4) === "RIFF" && content.toString("ascii", 8, 12) === "WEBP" ? "image/webp" : undefined;
    if (!mime) throw modelError("REFERENCE_FORMAT_UNSUPPORTED", `${label}需要 PNG、JPEG 或 WebP 图片，请转换格式后重试`, 415);
    return {url: `data:${mime};base64,${content.toString("base64")}`, role: "first_frame"};
}
