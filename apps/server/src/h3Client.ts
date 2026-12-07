export function createH3Client() {
  const baseUrl = process.env.H3_BASE_URL?.replace(/\/$/, "");
  const timeout = Number(process.env.H3_TIMEOUT_MS ?? 30000);
  async function health() {
    if (!baseUrl) return { configured: false, reachable: false };
    const response = await fetch(baseUrl, { signal: AbortSignal.timeout(timeout) });
    return { configured: true, reachable: response.ok, status: response.status };
  }
  async function request(path: string, body: unknown, signal?: AbortSignal) {
    if (!baseUrl) throw new Error("请先配置 H3_BASE_URL");
    const response = await fetch(new URL(path, `${baseUrl}/`), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: signal ?? AbortSignal.timeout(timeout) });
    if (!response.ok) throw new Error(`H3 服务请求失败：HTTP ${response.status}`);
    return response.json() as Promise<unknown>;
  }
  return { health, request };
}
