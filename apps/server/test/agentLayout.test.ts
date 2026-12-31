import { expect, test } from 'bun:test';
import { defaultAgentSettings, agentNodeId, type AgentState } from '@h3-video/shared/agentProject';
import { agentCanvas } from '../src/modules/agent/agentCanvas';
import { absoluteLayoutPosition, agentNodeSize, planAgentLayout, agentVisibility, type LayoutNode } from '@h3-video/shared/agentLayout';

const overlaps = (a: any, b: any) => {
  const x = absoluteLayoutPosition(a, [a,b]), y = absoluteLayoutPosition(b, [a,b]);
  const sa = a.data.agentSection ? { width: a.data.width, height: a.data.height } : agentNodeSize(a);
  const sb = b.data.agentSection ? { width: b.data.width, height: b.data.height } : agentNodeSize(b);
  return x.x < y.x + sb.width && x.x + sa.width > y.x && x.y < y.y + sb.height && x.y + sa.height > y.y;
};
function state(count = 12): AgentState {
  return { version: 1, projectId: 'p', canvasId: 'c', revision: 1, settings: defaultAgentSettings(), references: [], messages: [], tasks: [], selections: {}, updatedAt: 1,
    artifacts: { title: '长广告', script: '内容'.repeat(500), characters: '', setting: '', style: '', assets: [], output: { width: 720, height: 1280, fps: 24 },
      shots: Array.from({ length: count }, (_, i) => ({ id: 'shot-' + i, title: '镜头' + i, scene: '场景' + Math.floor(i / 3), script: '脚本'.repeat(100), prompt: '提示'.repeat(150), duration: 5,
        camera: '', narration: '', subtitle: '', referenceIds: [], assetIds: [], locked: false })) } };
}
const empty = { nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: .7 } };
test('55-node-scale Agent projection places measured cards in sections without overlap and remains stable on refresh', () => {
  const model = state(16);
  model.artifacts.assets = Array.from({ length: 5 }, (_, i) => ({ id: 'asset-' + i, kind: 'prop', title: '道具' + i, prompt: '', referenceIds: [], locked: false }));
  let canvas = agentCanvas(model, empty);
  expect(canvas.nodes.length).toBeGreaterThan(55);
  const shot = canvas.nodes.find((node: any) => node.data.agentKind === 'shot');
  shot.data.layoutSize = { width: 340, height: 1000 };
  canvas = agentCanvas(model, canvas);
  const groups = canvas.nodes.filter((node: any) => node.data.agentSection);
  expect(groups.map((node: any) => node.data.agentSection)).toEqual(['inputs','assets','shots','shots','shots','shots','shots','shots','film']);
  for (const group of groups) {
    const children = canvas.nodes.filter((node: any) => node.parentNode === group.id);
    if (group.data.layoutCollapsed) continue;
    for (let i = 0; i < children.length; i++) for (let j = i + 1; j < children.length; j++) expect(overlaps(children[i],children[j])).toBe(false);
  }
  for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) expect(overlaps(groups[i],groups[j])).toBe(false);
  const positions = canvas.nodes.map((node: any) => [node.id,node.position]);
  expect(agentCanvas(model,canvas).nodes.map((node: any) => [node.id,node.position])).toEqual(positions);
  expect(canvas.edges.length).toBeGreaterThan(40);
});

test('twelve Agent assets use a three-column by four-row grid and stay stable on refresh', () => {
  const model = state(1);
  model.artifacts.assets = Array.from({ length: 12 }, (_, i) => ({ id: 'asset-' + i, kind: 'prop', title: 'asset ' + i, prompt: '', referenceIds: [], locked: false }));
  const canvas = agentCanvas(model, empty);
  const assets = canvas.nodes.filter((node: any) => node.data.agentKind === 'asset');
  const xs = [...new Set(assets.map((node: any) => node.position.x))].sort((a: number, b: number) => a - b);
  const ys = [...new Set(assets.map((node: any) => node.position.y))].sort((a: number, b: number) => a - b);
  expect(xs).toHaveLength(3);
  expect(ys).toHaveLength(4);
  expect(ys.map(y => assets.filter((node: any) => node.position.y === y).length)).toEqual([3, 3, 3, 3]);
  expect(canvas.nodes.find((node: any) => node.data.agentSection === 'assets').data.height).toBeLessThan(1200);
  expect(agentCanvas(model, canvas).nodes.filter((node: any) => node.data.agentKind === 'asset').map((node: any) => [node.id, node.position]))
    .toEqual(assets.map((node: any) => [node.id, node.position]));
});

test('four and sixteen Agent assets form balanced square grids', () => {
  for (const [count, columns] of [[4, 2], [16, 4]]) {
    const model = state(1);
    model.artifacts.assets = Array.from({ length: count }, (_, index) => ({ id: `asset-${index}`, kind: 'prop' as const, title: `asset ${index}`, prompt: '', referenceIds: [], locked: false }));
    const canvas = agentCanvas(model, empty);
    const assets = canvas.nodes.filter((node: any) => node.data.agentKind === 'asset');
    const xs = new Set(assets.map((node: any) => node.position.x));
    const ys = new Set(assets.map((node: any) => node.position.y));
    expect(xs.size).toBe(columns);
    expect(ys.size).toBe(columns);
    for (const asset of assets) expect(asset.data.assetKind).toBe('prop');
  }
});

test('non-square asset counts choose near-square columns with the narrower tie', () => {
  for (const [count, columns, rows] of [[5, 2, 3], [7, 3, 3], [8, 3, 3], [10, 3, 4]]) {
    const model = state(1);
    model.artifacts.assets = Array.from({ length: count }, (_, index) => ({ id: `asset-${index}`, kind: 'prop' as const, title: `asset ${index}`, prompt: '', referenceIds: [], locked: false }));
    const assets = agentCanvas(model, empty).nodes.filter((node: any) => node.data.agentKind === 'asset');
    expect(new Set(assets.map((node: any) => node.position.x)).size).toBe(columns);
    expect(new Set(assets.map((node: any) => node.position.y)).size).toBe(rows);
  }
});

test('asset layout keeps related looks and views beside their parent after grouping by kind', () => {
  const model = state(1);
  model.artifacts.assets = [
    { id: 'prop', kind: 'prop', title: 'Prop', prompt: '', referenceIds: [], locked: false },
    { id: 'view', kind: 'view', parentId: 'look', title: 'View', prompt: '', referenceIds: [], locked: false },
    { id: 'scene', kind: 'scene', title: 'Scene', prompt: '', referenceIds: [], locked: false },
    { id: 'look', kind: 'look', parentId: 'person', title: 'Look', prompt: '', referenceIds: [], locked: false },
    { id: 'person', kind: 'character', title: 'Person', prompt: '', referenceIds: [], locked: false },
  ];
  const canvas = agentCanvas(model, empty);
  const ordered = canvas.nodes.filter((node: any) => node.data.agentKind === 'asset')
    .sort((a: any, b: any) => a.position.y - b.position.y || a.position.x - b.position.x)
    .map((node: any) => node.data.targetId);
  expect(ordered).toEqual(['person', 'look', 'view', 'scene', 'prop']);
  expect(canvas.nodes.find((node: any) => node.data.targetId === 'view').data.parentId).toBe('look');
});

test('measured asset previews repack into a compact grid', () => {
  const model = state(1);
  model.artifacts.assets = Array.from({ length: 12 }, (_, i) => ({ id: 'asset-' + i, kind: 'prop', title: 'asset ' + i, prompt: '', referenceIds: [], locked: false }));
  const initial = agentCanvas(model, empty);
  for (const asset of initial.nodes.filter((node: any) => node.data.agentKind === 'asset')) asset.data.layoutSize = { width: 170, height: 140 };
  const measured = agentCanvas(model, initial);
  const group = measured.nodes.find((node: any) => node.data.agentSection === 'assets');
  expect(group.data.width).toBeLessThan(800);
  expect(group.data.height).toBeLessThan(800);
});

test('existing single-column assets migrate to the compact grid', () => {
  const model = state(1);
  model.artifacts.assets = Array.from({ length: 12 }, (_, i) => ({ id: 'asset-' + i, kind: 'prop', title: 'asset ' + i, prompt: '', referenceIds: [], locked: false }));
  const old = agentCanvas(model, empty);
  old.nodes.filter((node: any) => node.data.agentKind === 'asset').forEach((node: any, index: number) => {
    node.position = { x: 40, y: 76 + index * 652 };
    node.data.layoutVersion = 1;
    node.data.layoutSize = { width: 170, height: 140 };
  });
  const migrated = agentCanvas(model, old);
  const assets = migrated.nodes.filter((node: any) => node.data.agentKind === 'asset');
  expect(new Set(assets.map((node: any) => node.position.x)).size).toBe(3);
  expect(new Set(assets.map((node: any) => node.position.y)).size).toBe(4);
  expect(migrated.nodes.find((node: any) => node.data.agentSection === 'assets').data.height).toBeLessThan(800);
});

test('manually positioned Agent assets stay pinned when their peers form a grid', () => {
  const model = state(1);
  model.artifacts.assets = Array.from({ length: 4 }, (_, i) => ({ id: 'asset-' + i, kind: 'prop', title: 'asset ' + i, prompt: '', referenceIds: [], locked: false }));
  const initial = agentCanvas(model, empty);
  const pinned = initial.nodes.find((node: any) => node.data.agentKind === 'asset');
  pinned.position = { x: 930, y: 1250 };
  pinned.data.layoutMode = 'manual';
  const canvas = agentCanvas(model, initial);
  expect(canvas.nodes.find((node: any) => node.id === pinned.id).position).toEqual({ x: 930, y: 1250 });
  const automatic = canvas.nodes.filter((node: any) => node.data.agentKind === 'asset' && node.id !== pinned.id);
  expect(automatic.map((node: any) => node.position.x)).toEqual([252, 40, 252]);
  expect(automatic.map((node: any) => node.position.y)).toEqual([76, 288, 288]);
});

test('layout version migration preserves manually positioned assets', () => {
  const model = state(1);
  model.artifacts.assets = Array.from({ length: 16 }, (_, i) => ({ id: `asset-${i}`, kind: 'prop' as const, title: `asset ${i}`, prompt: '', referenceIds: [], locked: false }));
  const old = agentCanvas(model, empty);
  const pinned = old.nodes.find((node: any) => node.data.targetId === 'asset-0');
  pinned.position = { x: 1020, y: 730 };
  pinned.data.layoutMode = 'manual';
  old.nodes.filter((node: any) => node.data.agentKind === 'asset').forEach((node: any) => node.data.layoutVersion = 2);
  const migrated = agentCanvas(model, old);
  expect(migrated.nodes.find((node: any) => node.id === pinned.id).position).toEqual({ x: 1020, y: 730 });
  expect(new Set(migrated.nodes.filter((node: any) => node.data.agentKind === 'asset' && node.id !== pinned.id).map((node: any) => node.position.x)).size).toBe(4);
});

test('manual positions survive regeneration, new nodes find space, and local arrangement leaves other scenes alone', () => {
  const model = state(4); let canvas = agentCanvas(model,empty);
  const manual = canvas.nodes.find((node: any) => node.data.agentKind === 'shot');
  manual.position = { x: 300, y: 1300 }; manual.data.layoutMode = 'manual';
  canvas = agentCanvas(model,canvas);
  expect(canvas.nodes.find((node: any) => node.id === manual.id).position).toEqual(manual.position);
  model.artifacts.shots.push({ ...model.artifacts.shots[0]!, id: 'new', scene: '场景0' });
  const expanded = agentCanvas(model,canvas);
  expect(expanded.nodes.find((node: any) => node.id === manual.id).position).toEqual(manual.position);
  const firstGroup = agentNodeId('group','场景0'), otherGroup = agentNodeId('group','场景1');
  const planned = planAgentLayout(expanded.nodes as LayoutNode[], { force: true, groupIds: [firstGroup] });
  expect(planned.get(firstGroup)).toBeDefined();
  expect(planned.get(firstGroup)?.position).toEqual(expanded.nodes.find((node: any) => node.id === firstGroup).position);
  expect(planned.get(otherGroup)?.position).toEqual(expanded.nodes.find((node: any) => node.id === otherGroup).position);
  const before = expanded.edges.map((edge: any) => [edge.source,edge.target]);
  expect(agentCanvas(model,expanded).edges.map((edge: any) => [edge.source,edge.target])).toEqual(before);
});

test('local arrangement does not move nodes in another managed section', () => {
  const model = state(4);
  const canvas = agentCanvas(model, empty);
  const target = agentNodeId('group', '场景0');
  const untouched = agentNodeId('group', '场景1');
  const before = canvas.nodes.filter((node: any) => node.id === untouched || node.parentNode === untouched)
    .map((node: any) => [node.id, node.position]);
  const selected = canvas.nodes.find((node: any) => node.parentNode === target);
  selected.position = { x: 900, y: 1400 };
  const plan = planAgentLayout(canvas.nodes as LayoutNode[], { force: true, groupIds: [target] });
  expect(canvas.nodes.filter((node: any) => node.id === untouched || node.parentNode === untouched)
    .map((node: any) => [node.id, plan.get(node.id)?.position ?? node.position])).toEqual(before);
});

test('local arrangement keeps its group anchored when other sections would displace it', () => {
  const model = state(4);
  const canvas = agentCanvas(model, empty);
  const target = agentNodeId('group', '场景0');
  const group = canvas.nodes.find((node: any) => node.id === target);
  group.position = { x: 55, y: 45 };
  const plan = planAgentLayout(canvas.nodes as LayoutNode[], { force: true, groupIds: [target] });
  expect(plan.get(target)?.position).toEqual({ x: 55, y: 45 });
});

test('manually positioned managed group survives a server refresh', () => {
  const model = state(1);
  const first = agentCanvas(model, empty);
  const group = first.nodes.find((node: any) => node.data.agentSection === 'assets');
  group.position = { x: 730, y: 620 };
  group.data.layoutMode = 'manual';
  const refreshed = agentCanvas(model, first);
  expect(refreshed.nodes.find((node: any) => node.id === group.id).position).toEqual({ x: 730, y: 620 });
});

test('unknown asset kinds and invalid parent links stay visible after known asset categories', () => {
  const model = state(1);
  model.artifacts.assets = [
    { id: 'unknown', kind: 'other' as any, title: 'Unknown', prompt: '', referenceIds: [], locked: false },
    { id: 'orphan', kind: 'view', parentId: 'missing', title: 'Orphan', prompt: '', referenceIds: [], locked: false },
    { id: 'prop', kind: 'prop', title: 'Prop', prompt: '', referenceIds: [], locked: false },
    { id: 'scene', kind: 'scene', title: 'Scene', prompt: '', referenceIds: [], locked: false },
  ];
  const canvas = agentCanvas(model, empty);
  const ordered = canvas.nodes.filter((node: any) => node.data.agentKind === 'asset')
    .sort((a: any, b: any) => a.position.y - b.position.y || a.position.x - b.position.x)
    .map((node: any) => node.data.targetId);
  expect(ordered).toEqual(['scene', 'prop', 'orphan', 'unknown']);
});

test('collapsed groups and problem filtering preserve the successful scene on the saved canvas', () => {
  const canvas = agentCanvas(state(4),empty);
  const group = canvas.nodes.find((node: any) => node.data.agentSection === 'shots');
  group.data.layoutCollapsed = true;
  const collapsed = agentCanvas(state(4),canvas);
  expect(collapsed.nodes.find((node: any) => node.id === group.id).data.layoutCollapsed).toBe(true);
  const target = collapsed.nodes.find((node: any) => node.data.agentKind === 'video');
  target.data.status = 'failed';
  const visible = agentVisibility(collapsed.nodes as LayoutNode[], true);
  expect(visible.has(group.id)).toBe(true);
  expect(visible.has(target.id)).toBe(false);
});
