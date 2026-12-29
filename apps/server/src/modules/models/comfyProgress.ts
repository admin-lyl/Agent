import type {GenerationProgress, GenerationStage} from "@h3-video/shared/generationTasks";
import {generationStageLabels} from "@h3-video/shared/generationTasks";

type Graph = Record<string, { class_type?: string }>;

export function stageForNode(graph: Graph, nodeId: string): GenerationStage | undefined {
    const name = graph[nodeId]?.class_type || "";
    if (/Sampler/.test(name) && !/Select/.test(name)) return "sampling";
    if (/VAEDecode/.test(name)) return "decoding";
    if (/CreateVideo|SaveVideo/.test(name)) return "saving";
    if (name) return "preparing";
}

/** Reduce provider events only. A successful status poll is not evidence of progress. */
export function reduceComfyProgress(previous: GenerationProgress, message: unknown, graph: Graph, promptId: string, now = Date.now()): GenerationProgress {
    const event = message as { type?: string; data?: Record<string, any> };
    if (!event?.data || (event.data.prompt_id && event.data.prompt_id !== promptId)) return previous;
    const data = event.data;
    let nodeId: string | undefined;
    let value: unknown, max: unknown;
    if (event.type === "executing" && data.node != null) nodeId = String(data.node);
    else if (event.type === "progress" && data.prompt_id === promptId) {
        nodeId = data.node != null ? String(data.node) : previous.nodeId;
        value = data.value;
        max = data.max;
    } else if (event.type === "progress_state" && data.prompt_id === promptId) {
        const nodes = Object.entries(data.nodes || {}) as Array<[string, Record<string, any>]>;
        const current = nodes.find(([, node]) => node.state === "running");
        if (current) {
            nodeId = String(current[1].display_node_id || current[0]);
            value = current[1].value;
            max = current[1].max;
        }
    }
    if (!nodeId) return previous;
    const detected = stageForNode(graph, nodeId);
    // H3 can load its audio decoder after sampling; this belongs to decoding.
    const stage = detected === "preparing" && graph[nodeId]?.class_type === "VAELoader" && ["sampling", "decoding"].includes(previous.stage || "") ? "decoding" : detected;
    if (!stage) return previous;
    const step = typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
    const total = typeof max === "number" && Number.isFinite(max) && max > 0 ? max : undefined;
    // ComfyUI uses 0/1 as the placeholder before a node reports a real step count.
    const sampling = stage === "sampling" && total !== undefined && step !== undefined && step <= total && !(event.type === "progress_state" && total === 1 && step === 0);
    // Reconnecting sends "executing" again; it must not reset an observed sample count.
    const next = {
        ...previous, stage, nodeId,
        step: sampling ? step : stage === previous.stage && nodeId === previous.nodeId ? previous.step : undefined,
        total: sampling ? total : stage === previous.stage && nodeId === previous.nodeId ? previous.total : undefined
    };
    if (next.stage === previous.stage && next.nodeId === previous.nodeId && next.step === previous.step && next.total === previous.total) return previous;
    // The reconnect snapshot tells us the current node, not when it started.
    if (event.type === "executing" && !data.prompt_id) return next;
    const text = sampling ? `采样 ${step}/${total} 步` : generationStageLabels[stage];
    return {...next, lastProgressAt: now, events: [...previous.events, {at: now, message: text}].slice(-20)};
}

export function watchComfyProgress(baseUrl: string, clientId: string, promptId: string, graph: Graph, read: () => GenerationProgress, save: (progress: GenerationProgress) => void) {
    const url = new URL("ws", baseUrl.replace(/\/+$/, "") + "/");
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.searchParams.set("clientId", clientId);
    const socket = new WebSocket(url);
    socket.addEventListener("message", event => {
        if (typeof event.data !== "string") return; // Ignore binary preview frames.
        try {
            const previous = read();
            const next = reduceComfyProgress(previous, JSON.parse(event.data), graph, promptId);
            if (next !== previous) save(next);
        } catch { /* Malformed/unsupported events never change the task's lifecycle. */
        }
    });
    socket.addEventListener("error", () => socket.close());
    return socket;
}
