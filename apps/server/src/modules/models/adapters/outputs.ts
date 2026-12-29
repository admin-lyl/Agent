import {modelError} from '../modelStore';

// Compatible services may mirror outputs under both keys; preserve unique valid rows from either alias.
export function imageResultRows(result: Record<string, any>) {
    const rows: Array<{ url?: string; b64_json?: string; mimeType?: string }> = [];
    const seen = new Set<string>();
    for (const row of [...(Array.isArray(result.images) ? result.images : []), ...(Array.isArray(result.data) ? result.data : [])]) {
        if (!row || typeof row !== "object") continue;
        const key = typeof row.b64_json === "string" && row.b64_json.trim() ? `base64:${row.b64_json}`
            : typeof row.url === "string" && row.url.trim() ? `url:${row.url}` : undefined;
        if (!key || seen.has(key)) continue;
        seen.add(key);
        rows.push(row);
    }
    return rows;
}

export function safeRemoteUrl(value: string) {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    if (url.protocol !== "https:" || host === "localhost" || host === "::1" || /^127\./.test(host) || /^10\./.test(host)
        || /^192\.168\./.test(host) || /^169\.254\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host)) {
        throw modelError("UNSAFE_OUTPUT_URL", "供应商返回了不允许下载的结果地址", 502);
    }
    return url;
}

export async function responseBytes(response: Response) {
    const length = Number(response.headers.get("content-length") || 0);
    if (!response.ok || !response.body) throw modelError("OUTPUT_DOWNLOAD_FAILED", `读取生成结果失败：HTTP ${response.status}`, 502);
    if (length > 100 * 1024 * 1024) throw modelError("OUTPUT_TOO_LARGE", "生成结果超过 100MB，无法保存", 502);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.byteLength > 100 * 1024 * 1024) throw modelError("OUTPUT_TOO_LARGE", "生成结果超过 100MB，无法保存", 502);
    return {bytes, contentType: response.headers.get("content-type")?.split(";")[0] || "application/octet-stream"};
}

export function imageContentType(contentType: string, bytes: Buffer) {
    if (contentType.startsWith("image/")) return contentType;
    if (contentType && !/octet-stream|binary/i.test(contentType)) return undefined;
    if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
    if (bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "image/webp";
    if (bytes.length >= 6 && (bytes.toString("ascii", 0, 6) === "GIF87a" || bytes.toString("ascii", 0, 6) === "GIF89a")) return "image/gif";
    return undefined;
}

// 部分对象存储/CDN 会用 application/octet-stream 返回 mp4，这里用 ISO BMFF 的 ftyp box 兜底判断，
// 避免把真实视频当成"供应商结果不是视频"丢掉。
export function looksLikeVideo(contentType: string, bytes: Buffer) {
    if (contentType.startsWith("video/")) return true;
    if (contentType && !/octet-stream|binary/i.test(contentType)) return false;
    return bytes.length > 12 && bytes.subarray(4, 8).toString("latin1") === "ftyp";
}
