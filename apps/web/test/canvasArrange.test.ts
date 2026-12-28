import { expect, test } from 'bun:test';
import { planCanvasLayout } from '../src/pages/canvas/arrange';

test('global arrangement lays out managed and ordinary groups as connected top-level units', () => {
  const nodes = [
    { id: 'assets', type: 'canvasGroup', position: { x: 900, y: 800 }, dimensions: { width: 540, height: 420 }, data: { agentSection: 'assets' } },
    { id: 'asset-child', type: 'imageGeneration', parentNode: 'assets', position: { x: 40, y: 76 }, dimensions: { width: 180, height: 180 }, data: { agentManaged: true } },
    { id: 'manual-group', type: 'canvasGroup', position: { x: -800, y: 300 }, style: { width: '420px', height: '300px' }, data: { label: 'Reference set' } },
    { id: 'reference', type: 'image', parentNode: 'manual-group', position: { x: 32, y: 54 }, dimensions: { width: 220, height: 160 }, data: {} },
    { id: 'result', type: 'text', position: { x: 50, y: 1200 }, dimensions: { width: 260, height: 180 }, data: {} },
    { id: 'unconnected', type: 'video', position: { x: -1000, y: -800 }, dimensions: { width: 320, height: 220 }, data: {} },
  ];
  const edges = [{ id: 'asset-to-result', source: 'asset-child', target: 'result' }];

  const plan = planCanvasLayout(nodes, edges);

  expect([...plan.keys()].sort()).toEqual(['assets', 'manual-group', 'result', 'unconnected']);
  expect(plan.get('assets')!.x + 540).toBeLessThanOrEqual(plan.get('result')!.x);
  expect(nodes.find(node => node.id === 'asset-child')!.position).toEqual({ x: 40, y: 76 });
  expect(nodes.find(node => node.id === 'reference')!.parentNode).toBe('manual-group');
  const boxes = [...plan].map(([id, position]) => {
    const node = nodes.find(item => item.id === id)!;
    return { ...position, width: node.dimensions?.width || Number.parseFloat(node.style?.width || '0'), height: node.dimensions?.height || Number.parseFloat(node.style?.height || '0') };
  });
  for (let left = 0; left < boxes.length; left++) for (let right = left + 1; right < boxes.length; right++) {
    const a = boxes[left]!, b = boxes[right]!;
    expect(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y).toBe(true);
  }
});
