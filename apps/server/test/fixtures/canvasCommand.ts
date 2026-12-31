/** Legacy scenario fixtures bind each save to an explicit fetched version; HTTP itself never fills targets. */
export async function fixtureCanvasCommand(baseUrl: string, path: string, body: any, method: string) {
    if (method !== 'PUT' || !/^\/api\/canvases\/[^/?]+$/.test(path) || body?.commandId) return body;
    const response = await fetch(baseUrl + path, {headers: {'X-Canvas-Commands': '1'}}), payload = await response.json();
    if (!response.ok) return body;
    return {...body, commandId: crypto.randomUUID(), expectedDocumentRevision: Number(payload.data?.meta?.writeCommit?.documentRevision) || 0};
}
