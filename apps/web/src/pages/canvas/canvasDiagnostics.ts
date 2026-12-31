// Explicitly enabled by a diagnostic session; never retain document text or media.
type DiagnosticWindow = Window & {__H3_CANVAS_DIAGNOSTICS__?: Record<string, unknown>[]};
const hash = (value: unknown) => {
    let result = 2166136261;
    for (const char of JSON.stringify(value) ?? '') result = Math.imul(result ^ char.charCodeAt(0), 16777619);
    return (result >>> 0).toString(16);
};

export function traceCanvas(event: string, read: () => {nodes?: any[]; viewport?: unknown}, detail: Record<string, unknown> = {}) {
    if (typeof window === 'undefined') return;
    const entries = (window as DiagnosticWindow).__H3_CANVAS_DIAGNOSTICS__;
    if (!Array.isArray(entries)) return;
    const document = read();
    entries.push({sequence: Number(entries.at(-1)?.sequence ?? 0) + 1, at: Date.now(), event, ...detail, hash: hash(document), viewport: document.viewport ? {...document.viewport as object} : undefined,
        nodes: document.nodes?.slice(0, 200).map(node => ({id: node.id, position: {...node.position}, width: node.data?.width, styleWidth: node.style?.width,
            data: Object.fromEntries(Object.entries(node.data ?? {}).map(([key, value]) => [key, hash(value)]))}))});
    if (entries.length > 300) entries.splice(0, entries.length - 300);
}
