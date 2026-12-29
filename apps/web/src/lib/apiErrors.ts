export const backendUnavailableMessage = "无法连接 H3-Video 后端，请确认一键启动窗口仍在运行。";

export function isNetworkError(error: unknown) {
    if (error instanceof TypeError) return true;
    const message = error instanceof Error ? error.message : String(error);
    return /failed to fetch|fetch failed|networkerror|network request failed|load failed|timed? out|timeout/i.test(message);
}

export function userFacingApiError(error: unknown, fallback = backendUnavailableMessage) {
    if (isNetworkError(error)) return fallback;
    return error instanceof Error && error.message ? error.message : fallback;
}
