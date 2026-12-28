import dagre from "@dagrejs/dagre";
import type { useVueFlow } from "@vue-flow/core";

export type FlowStore = ReturnType<typeof useVueFlow>;

export type ArrangeNode = {
  id: string;
  parentNode?: string;
  position: { x: number; y: number };
  dimensions?: { width: number; height: number };
  style?: { width?: string | number; height?: string | number };
  data?: { width?: number; height?: number; [key: string]: unknown };
};

/** Arrange root nodes as units, including both ordinary and managed groups. */
export function planCanvasLayout(nodes: ArrangeNode[], edges: { source: string; target: string }[], aspectRatio = 1.6) {
  const roots = nodes.filter(node => !node.parentNode || !nodes.some(parent => parent.id === node.parentNode));
  const result = new Map<string, { x: number; y: number }>();
  if (!roots.length) return result;
  const byId = new Map(nodes.map(node => [node.id, node]));
  const rootId = (id: string) => {
    let node = byId.get(id);
    const seen = new Set<string>();
    while (node?.parentNode && byId.has(node.parentNode) && !seen.has(node.parentNode)) {
      seen.add(node.id);
      node = byId.get(node.parentNode);
    }
    return node?.id;
  };
  const dimensions = (node: ArrangeNode) => ({
    width: node.dimensions?.width || Number.parseFloat(String(node.style?.width ?? '')) || node.data?.width || 260,
    height: node.dimensions?.height || Number.parseFloat(String(node.style?.height ?? '')) || node.data?.height || 160,
  });
  const widths = roots.map(node => dimensions(node).width).sort((a, b) => a - b);
  const heights = roots.map(node => dimensions(node).height).sort((a, b) => a - b);
  const nodeGap = Math.max(96, Math.min(160, heights[Math.floor(heights.length / 2)]! / 4));
  const rankGap = Math.max(160, Math.min(320, widths[Math.floor(widths.length / 2)]! / 2));
  const groupGap = Math.max(nodeGap, rankGap) * 1.5;
  const graph = new dagre.graphlib.Graph();
  graph.setGraph({ rankdir: 'LR', rankalign: 'top', nodesep: nodeGap, ranksep: rankGap, edgesep: 32 });
  graph.setDefaultEdgeLabel(() => ({}));
  roots.forEach(node => graph.setNode(node.id, dimensions(node)));
  for (const edge of edges) {
    const source = rootId(edge.source), target = rootId(edge.target);
    if (source && target && source !== target && graph.hasNode(source) && graph.hasNode(target)) graph.setEdge(source, target);
  }
  const groups = dagre.graphlib.alg.components(graph).map(ids => {
    const selected = new Set(ids);
    const subgraph = graph.filterNodes(id => selected.has(id));
    subgraph.setGraph({ ...graph.graph() });
    dagre.layout(subgraph);
    return { ids, graph: subgraph, width: subgraph.graph().width as number, height: subgraph.graph().height as number };
  });
  const ratio = Math.max(0.75, Math.min(2, aspectRatio));
  const area = groups.reduce((sum, group) => sum + (group.width + groupGap) * (group.height + groupGap), 0);
  const rowWidth = Math.max(...groups.map(group => group.width), Math.sqrt(area * ratio));
  const origin = { x: Math.min(...roots.map(node => node.position.x)), y: Math.min(...roots.map(node => node.position.y)) };
  let x = 0, y = 0, rowHeight = 0;
  for (const group of groups) {
    if (x > 0 && x + group.width > rowWidth) { x = 0; y += rowHeight + groupGap; rowHeight = 0; }
    for (const id of group.ids) {
      const node = group.graph.node(id);
      result.set(id, { x: Math.round(origin.x + x + node.x - node.width / 2), y: Math.round(origin.y + y + node.y - node.height / 2) });
    }
    x += group.width + groupGap;
    rowHeight = Math.max(rowHeight, group.height);
  }
  return result;
}

const STORYBOARD_ORIGIN = { x: 80, y: 80 };
const PAIR_GAP = 56;
const GROUP_COLUMN_GAP = 112;
const GROUP_ROW_GAP = 88;
const MERGE_GAP = 160;
const MERGE_STACK_GAP = 48;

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
    const order = mergeNodes[0]?.data?.shotOrder as string[] | undefined;
    const orderByShot = new Map(order?.map((shotId, index) => [String(shotId), index]) ?? []);
    const originalIndex = new Map(shotNodes.map((node, index) => [node.id, index]));
    const ordered = [...shotNodes].sort((left, right) => {
      const leftOrder = orderByShot.get(String(left.data?.shotId));
      const rightOrder = orderByShot.get(String(right.data?.shotId));
      if (leftOrder !== undefined || rightOrder !== undefined) {
        return (leftOrder ?? Number.MAX_SAFE_INTEGER) - (rightOrder ?? Number.MAX_SAFE_INTEGER);
      }
      const shotDifference = Number(left.data?.shotNumber || 0) - Number(right.data?.shotNumber || 0);
      return shotDifference || (originalIndex.get(left.id) ?? 0) - (originalIndex.get(right.id) ?? 0);
    });
    const columns = ordered.length <= 2 || ordered.length > 8 ? 1 : 2;
    const rowsPerColumn = Math.ceil(ordered.length / columns);
    const groups = ordered.map((script, index) => {
      const video = videoByShot.get(String(script.data?.shotId))!;
      const scriptSize = sizeOf(script);
      const videoSize = sizeOf(video);
      return {
        script,
        video,
        scriptSize,
        videoSize,
        column: Math.floor(index / rowsPerColumn),
        row: index % rowsPerColumn,
        width: scriptSize.width + PAIR_GAP + videoSize.width,
        height: Math.max(scriptSize.height, videoSize.height),
      };
    });
    const rowCount = rowsPerColumn;
    const columnWidths = Array.from({ length: columns }, (_, column) =>
      Math.max(...groups.filter((group) => group.column === column).map((group) => group.width)),
    );
    const rowHeights = Array.from({ length: rowCount }, (_, row) =>
      Math.max(...groups.filter((group) => group.row === row).map((group) => group.height)),
    );
    const columnOffsets = columnWidths.map((_, column) =>
      columnWidths.slice(0, column).reduce((sum, width) => sum + width, 0) + column * GROUP_COLUMN_GAP,
    );
    const rowOffsets = rowHeights.map((_, row) =>
      rowHeights.slice(0, row).reduce((sum, height) => sum + height, 0) + row * GROUP_ROW_GAP,
    );

    for (const group of groups) {
      const cellX = STORYBOARD_ORIGIN.x + columnOffsets[group.column]!;
      const x = cellX + (columnWidths[group.column]! - group.width) / 2;
      const y = STORYBOARD_ORIGIN.y + rowOffsets[group.row]!;
      flow.updateNode(group.script.id, { position: { x: Math.round(x), y: Math.round(y) } });
      flow.updateNode(group.video.id, {
        position: { x: Math.round(x + group.scriptSize.width + PAIR_GAP), y: Math.round(y) },
      });
    }

    const gridWidth = columnWidths.reduce((sum, width) => sum + width, 0) + (columns - 1) * GROUP_COLUMN_GAP;
    const gridHeight = rowHeights.reduce((sum, height) => sum + height, 0) + (rowCount - 1) * GROUP_ROW_GAP;
    const mergeSizes = mergeNodes.map(sizeOf);
    const mergeStackHeight = mergeSizes.reduce((sum, size) => sum + size.height, 0)
      + Math.max(0, mergeNodes.length - 1) * MERGE_STACK_GAP;
    const mergeX = STORYBOARD_ORIGIN.x + gridWidth + MERGE_GAP;
    let mergeY = STORYBOARD_ORIGIN.y + Math.max(0, (gridHeight - mergeStackHeight) / 2);
    mergeNodes.forEach((node, index) => {
      flow.updateNode(node.id, { position: { x: Math.round(mergeX), y: Math.round(mergeY) } });
      mergeY += mergeSizes[index]!.height + MERGE_STACK_GAP;
    });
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
