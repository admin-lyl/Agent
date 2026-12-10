import dagre from "@dagrejs/dagre";
import type { useVueFlow } from "@vue-flow/core";

export type FlowStore = ReturnType<typeof useVueFlow>;

function sizeOf(node: { dimensions?: { width: number; height: number } }) {
  return {
    width: node.dimensions?.width || 260,
    height: node.dimensions?.height || 160,
  };
}

/**
 * 分镜画布按镜头编号排成泳道；普通自由画布继续使用连线布局。
 * 后台制作不依赖节点位置，镜头顺序由正式分镜记录与 shotOrder 表达。
 */
export function layoutCanvas(flow: FlowStore) {
  const nodes = flow.getNodes.value.filter((node) => !node.parentNode && node.type !== "canvasGroup");
  if (nodes.length < 2) return;
  const shotNodes = nodes.filter((node) => node.type === "storyboardShot" && node.data?.shotId);
  const videoNodes = nodes.filter((node) => node.type === "videoGeneration" && node.data?.shotId);
  const mergeNodes = nodes.filter((node) => node.type === "videoMerge");
  const videoByShot = new Map(videoNodes.map((node) => [String(node.data?.shotId), node]));
  if (shotNodes.length && shotNodes.every((node) => videoByShot.has(String(node.data?.shotId)))) {
    const ordered = [...shotNodes].sort((left, right) => Number(left.data?.shotNumber || 0) - Number(right.data?.shotNumber || 0));
    const scriptX = 80;
    const videoX = scriptX + 360;
    const mergeX = videoX + 390;
    let y = 80;
    for (const script of ordered) {
      const video = videoByShot.get(String(script.data?.shotId))!;
      flow.updateNode(script.id, { position: { x: scriptX, y } });
      flow.updateNode(video.id, { position: { x: videoX, y } });
      const scriptHeight = script.dimensions?.height || 360;
      const videoHeight = video.dimensions?.height || 420;
      y += Math.max(scriptHeight, videoHeight) + 72;
    }
    mergeNodes.forEach((node) => flow.updateNode(node.id, { position: { x: mergeX, y } }));
    return;
  }
  const ids = new Set(nodes.map((node) => node.id));
  const graph = new dagre.graphlib.Graph();
  graph.setGraph({ rankdir: "LR", nodesep: 56, ranksep: 140, marginx: 40, marginy: 40 });
  graph.setDefaultEdgeLabel(() => ({}));
  for (const node of nodes) graph.setNode(node.id, sizeOf(node));
  for (const edge of flow.getEdges.value) {
    if (ids.has(edge.source) && ids.has(edge.target)) graph.setEdge(edge.source, edge.target);
  }
  dagre.layout(graph);
  for (const node of nodes) {
    const point = graph.node(node.id);
    flow.updateNode(node.id, {
      position: {
        x: Math.round(point.x - point.width / 2),
        y: Math.round(point.y - point.height / 2),
      },
    });
  }
}

export type ArrangeMode = "horizontal" | "vertical" | "grid";

export function arrangeSelection(flow: FlowStore, mode: ArrangeMode) {
  const selected = flow.getSelectedNodes.value.filter((node) => node.type !== "canvasGroup");
  if (selected.length < 2) return;
  const items = selected.map((node) => ({ node, size: sizeOf(node) }));
  const minX = Math.min(...items.map((item) => item.node.position.x));
  const minY = Math.min(...items.map((item) => item.node.position.y));

  if (mode === "horizontal") {
    const sorted = [...items].sort((left, right) => left.node.position.x - right.node.position.x);
    let cursor = minX;
    for (const item of sorted) {
      flow.updateNode(item.node.id, { position: { x: Math.round(cursor), y: Math.round(minY) } });
      cursor += item.size.width + 56;
    }
    return;
  }

  if (mode === "vertical") {
    const sorted = [...items].sort((left, right) => left.node.position.y - right.node.position.y);
    let cursor = minY;
    for (const item of sorted) {
      flow.updateNode(item.node.id, { position: { x: Math.round(minX), y: Math.round(cursor) } });
      cursor += item.size.height + 40;
    }
    return;
  }

  const columns = Math.ceil(Math.sqrt(items.length));
  const cellWidth = Math.max(...items.map((item) => item.size.width)) + 56;
  const cellHeight = Math.max(...items.map((item) => item.size.height)) + 48;
  const sorted = [...items].sort((left, right) =>
    Math.round(left.node.position.y / 80) - Math.round(right.node.position.y / 80)
    || left.node.position.x - right.node.position.x);
  sorted.forEach((item, index) => {
    flow.updateNode(item.node.id, {
      position: {
        x: Math.round(minX + (index % columns) * cellWidth),
        y: Math.round(minY + Math.floor(index / columns) * cellHeight),
      },
    });
  });
}
