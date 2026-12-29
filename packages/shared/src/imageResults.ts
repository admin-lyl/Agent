export type ImageRequestInfo = {
    adapterType: string;
    endpoint: string;
    submittedAt: number;
    // Exact request fields, excluding prompts, credentials and image payloads.
    parameters: Record<string, string | number>;
};

export type ImageResultInfo = {
    requestedCount: number;
    returnedCount: number;
    savedCount: number;
    complete: boolean;
    message?: string;
};

export function imageResultInfo(requestedCount: number, returnedCount: number, savedCount: number): ImageResultInfo {
    const complete = requestedCount === returnedCount && savedCount === returnedCount;
    const message = complete ? undefined : requestedCount !== returnedCount
        ? `请求 ${requestedCount} 张，实际返回 ${returnedCount} 张；已保存 ${savedCount} 张，现有图片可继续使用。`
        : `接口返回 ${returnedCount} 张，已保存 ${savedCount} 张，请检查结果保存情况。`;
    return {requestedCount, returnedCount, savedCount, complete, ...(message ? {message} : {})};
}
