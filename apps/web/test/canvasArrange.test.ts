import {expect, test} from 'bun:test';
import {
    planCanvasLayout,
    arrangeSelection,
    canArrangeNodes,
    layoutCanvas,
    planSelectionGroup
} from '../src/pages/canvas/arrange';

test('global arrangement lays out managed and ordinary groups as connected top-level units', () => {
    const nodes = [
        {
            id: 'assets',
            type: 'canvasGroup',
            position: {x: 900, y: 800},
            dimensions: {width: 540, height: 420},
            data: {agentSection: 'assets'}
        },
        {
            id: 'asset-child',
            type: 'imageGeneration',
            parentNode: 'assets',
            position: {x: 40, y: 76},
            dimensions: {width: 180, height: 180},
            data: {agentManaged: true}
        },
        {
            id: 'manual-group',
            type: 'canvasGroup',
            position: {x: -800, y: 300},
            style: {width: '420px', height: '300px'},
            data: {label: 'Reference set'}
        },
        {
            id: 'reference',
            type: 'image',
            parentNode: 'manual-group',
            position: {x: 32, y: 54},
            dimensions: {width: 220, height: 160},
            data: {}
        },
        {id: 'result', type: 'text', position: {x: 50, y: 1200}, dimensions: {width: 260, height: 180}, data: {}},
        {
            id: 'unconnected',
            type: 'video',
            position: {x: -1000, y: -800},
            dimensions: {width: 320, height: 220},
            data: {}
        },
    ];
    const edges = [{id: 'asset-to-result', source: 'asset-child', target: 'result'}];

    const plan = planCanvasLayout(nodes, edges);

    expect([...plan.keys()].sort()).toEqual(['assets', 'manual-group', 'result', 'unconnected']);
    expect(plan.get('assets')!.x + 540).toBeLessThanOrEqual(plan.get('result')!.x);
    expect(nodes.find(node => node.id === 'asset-child')!.position).toEqual({x: 40, y: 76});
    expect(nodes.find(node => node.id === 'reference')!.parentNode).toBe('manual-group');
    const boxes = [...plan].map(([id, position]) => {
        const node = nodes.find(item => item.id === id)!;
        return {
            ...position,
            width: node.dimensions?.width || Number.parseFloat(node.style?.width || '0'),
            height: node.dimensions?.height || Number.parseFloat(node.style?.height || '0')
        };
    });
    for (let left = 0; left < boxes.length; left++) for (let right = left + 1; right < boxes.length; right++) {
        const a = boxes[left]!, b = boxes[right]!;
        expect(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y).toBe(true);
    }
});

test('selection arrangement treats groups as selected units and refuses mixed parent spaces', () => {
    const updated = new Map<string, { x: number; y: number }>();
    const flow: any = {
        getSelectedNodes: {
            value: [
                {id: 'group-a', type: 'canvasGroup', position: {x: 0, y: 0}, dimensions: {width: 500, height: 300}},
                {id: 'group-b', type: 'canvasGroup', position: {x: 900, y: 200}, dimensions: {width: 400, height: 280}},
            ]
        }, getNodes: {value: []}, updateNode: (id: string, patch: any) => updated.set(id, patch.position)
    };
    arrangeSelection(flow, 'horizontal');
    expect(updated.get('group-a')).toEqual({x: 0, y: 0});
    expect(updated.get('group-b')!.x).toBeGreaterThan(500);
    updated.clear();
    flow.getSelectedNodes.value = [{
        id: 'child',
        type: 'text',
        parentNode: 'parent',
        position: {x: 20, y: 30},
        dimensions: {width: 200, height: 100}
    }, {id: 'root', type: 'text', position: {x: 900, y: 30}, dimensions: {width: 200, height: 100}}];
    flow.getNodes.value = [{id: 'parent', type: 'canvasGroup', position: {x: 100, y: 100}}];
    arrangeSelection(flow, 'grid');
    expect(updated.size).toBe(0);
    expect(canArrangeNodes(flow.getSelectedNodes.value, flow.getNodes.value)).toBe(false);
});

test('group reparenting uses root nodes from each group as the movable units', () => {
    const nodes = [{
        id: 'group-a',
        type: 'canvasGroup',
        position: {x: 100, y: 100},
        dimensions: {width: 400, height: 300}
    }, {
        id: 'child-a',
        type: 'text',
        parentNode: 'group-a',
        position: {x: 40, y: 50},
        dimensions: {width: 100, height: 80}
    }, {id: 'root-b', type: 'image', position: {x: 900, y: 200}, dimensions: {width: 200, height: 120}}, {
        id: 'group-b',
        type: 'canvasGroup',
        position: {x: 500, y: 500},
        dimensions: {width: 300, height: 200}
    }, {
        id: 'child-b',
        type: 'text',
        parentNode: 'group-b',
        position: {x: 20, y: 30},
        dimensions: {width: 100, height: 80}
    }];
    const plan = planSelectionGroup([nodes[1]!, nodes[2]!, nodes[4]!], nodes)!;
    expect(plan.roots.map(node => node.id)).toEqual(['child-a', 'root-b', 'child-b']);
    expect(plan.positions.get('child-a')).toEqual({x: 140, y: 150});
    expect(plan.positions.get('child-b')).toEqual({x: 520, y: 530});
    expect(plan.position).toEqual({x: 108, y: 78});
    expect(plan.width).toBe(1024);
    expect(plan.height).toBe(564);
    const grouped = plan.roots.map(node => ({
        id: node.id,
        position: {
            x: plan.positions.get(node.id)!.x - plan.position.x,
            y: plan.positions.get(node.id)!.y - plan.position.y
        }
    }));
    expect(grouped.map(node => ({
        id: node.id,
        x: node.position.x + plan.position.x,
        y: node.position.y + plan.position.y
    }))).toEqual([{id: 'child-a', x: 140, y: 150}, {id: 'root-b', x: 900, y: 200}, {id: 'child-b', x: 520, y: 530}]);
});

test('storyboard lane layout keeps extra nodes below incomplete shots', () => {
    const values = [
        {
            id: 'script-1',
            type: 'storyboardShot',
            position: {x: 0, y: 0},
            dimensions: {width: 280, height: 220},
            data: {shotId: 'one', shotNumber: 1}
        },
        {
            id: 'video-1',
            type: 'videoGeneration',
            position: {x: 0, y: 0},
            dimensions: {width: 280, height: 220},
            data: {shotId: 'one'}
        },
        {
            id: 'script-2',
            type: 'storyboardShot',
            position: {x: 0, y: 0},
            dimensions: {width: 280, height: 220},
            data: {shotId: 'two', shotNumber: 2}
        },
        {
            id: 'setup-image',
            type: 'imageGeneration',
            position: {x: 0, y: 0},
            dimensions: {width: 260, height: 180},
            data: {}
        },
        {id: 'asset-text', type: 'text', position: {x: 0, y: 0}, dimensions: {width: 260, height: 160}, data: {}},
    ];
    const positions = new Map<string, any>();
    const flow: any = {
        getNodes: {value: values},
        getEdges: {value: []},
        updateNode: (id: string, patch: any) => positions.set(id, patch.position)
    };
    layoutCanvas(flow);
    expect(positions.has('script-1')).toBe(true);
    expect(positions.has('script-2')).toBe(true);
    expect(positions.has('video-1')).toBe(true);
    expect(positions.has('setup-image')).toBe(true);
    expect(positions.has('asset-text')).toBe(true);
    expect(positions.get('setup-image').y).toBeGreaterThan(positions.get('script-2').y + 220);
    expect(positions.get('asset-text').y).toBeGreaterThan(positions.get('setup-image').y + 180);
});
