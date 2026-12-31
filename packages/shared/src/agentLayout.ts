export type LayoutSection = 'inputs' | 'assets' | 'shots' | 'film';
export type LayoutNode = {
    id: string; type?: string; parentNode?: string; position: { x: number; y: number };
    dimensions?: { width: number; height: number }; style?: any; data: Record<string, any>
};
export const agentLayoutVersion = 3;

export function agentNodeSize(node: LayoutNode) {
    const measured = node.data.layoutSize;
    const width = Number(measured?.width) || node.dimensions?.width || Number(node.data.width) || (node.data.agentKind === 'asset' ? 180 : node.type === 'text' ? 240 : node.type === 'storyboardShot' ? 280 : 320);
    const height = Number(measured?.height) || node.dimensions?.height || (node.data.agentKind === 'asset' ? 180 : node.data.agentKind === 'brief' || node.data.agentKind === 'reference' ? 340 : node.data.agentKind === 'film' ? 540 : 620);
    return {width: Math.max(120, width), height: Math.max(80, height)};
}

type Box = { x: number; y: number; width: number; height: number };
const intersects = (a: Box, b: Box, gap: number) => a.x < b.x + b.width + gap && a.x + a.width + gap > b.x && a.y < b.y + b.height + gap && a.y + a.height + gap > b.y;

function freePosition(position: { x: number; y: number }, size: {
    width: number;
    height: number
}, occupied: Box[], gap: number) {
    const box = {...position, ...size};
    for (let i = 0; i <= occupied.length; i++) {
        const overlaps = occupied.filter(other => intersects(box, other, gap));
        if (!overlaps.length) break;
        box.y = Math.max(...overlaps.map(other => other.y + other.height + gap));
    }
    return {x: Math.round(box.x), y: Math.round(box.y)};
}

export function absoluteLayoutPosition(node: LayoutNode, nodes: LayoutNode[]) {
    let point = {...node.position}, current = node;
    const seen = new Set([node.id]);
    while (current.parentNode) {
        const parent = nodes.find(item => item.id === current.parentNode);
        if (!parent || seen.has(parent.id)) break;
        seen.add(parent.id);
        point = {x: point.x + parent.position.x, y: point.y + parent.position.y};
        current = parent;
    }
    return point;
}

const assetKinds = ['character', 'scene', 'prop', 'product', 'look', 'view'];

function orderedAssets(children: LayoutNode[]) {
    const byTargetId = new Map(children.map(node => [String(node.data.targetId || ''), node]));
    const index = new Map(children.map((node, position) => [node.id, position]));
    const validParent = (node: LayoutNode) => {
        const parent = byTargetId.get(String(node.data.parentId || ''));
        if (!parent || parent.id === node.id) return;
        const kind = String(node.data.assetKind || ''), parentKind = String(parent.data.assetKind || '');
        return kind === 'look' && parentKind === 'character' || kind === 'view' && ['character', 'look', 'scene', 'prop', 'product'].includes(parentKind) ? parent : undefined;
    };
    const kindOrder = (node: LayoutNode) => {
        const position = assetKinds.indexOf(String(node.data.assetKind));
        return position < 0 ? assetKinds.length : position;
    };
    const roots = children.filter(node => !validParent(node)).sort((a, b) =>
        kindOrder(a) - kindOrder(b) || index.get(a.id)! - index.get(b.id)!);
    const result: LayoutNode[] = [], seen = new Set<string>();
    const visit = (node: LayoutNode) => {
        if (seen.has(node.id)) return;
        seen.add(node.id);
        result.push(node);
        children.filter(child => validParent(child)?.id === node.id).forEach(visit);
    };
    roots.forEach(visit);
    children.forEach(visit);
    return result;
}

function balancedColumns(count: number) {
    if (count <= 1) return 1;
    const root = Math.sqrt(count);
    const candidates = [Math.floor(root), Math.ceil(root)].filter(columns => columns > 0);
    return candidates.sort((left, right) =>
        Math.abs(Math.ceil(count / left) - left) - Math.abs(Math.ceil(count / right) - right)
        || left - right)[0]!;
}

/** Pure geometry: identities, references, task results and the viewport never change. */
export function planAgentLayout(nodes: LayoutNode[], options: { force?: boolean; groupIds?: string[] } = {}) {
    const groups = nodes.filter(node => node.type === 'canvasGroup' && node.data.agentSection);
    const result = new Map<string, { position: { x: number; y: number }; width?: number; height?: number }>();
    const sizes = new Map<string, { width: number; height: number }>();
    const selected = (id: string) => !options.groupIds || options.groupIds.includes(id);
    const pinned = (node: LayoutNode) => node.data.layoutMode === 'manual' && !(options.force && selected(node.parentNode || node.id));
    const groupPinned = (group: LayoutNode) => pinned(group) || nodes.some(node => node.parentNode === group.id && pinned(node));
    const widths = groups.flatMap(group => nodes.filter(node => node.parentNode === group.id).map(node => agentNodeSize(node).width));
    const gap = Math.max(96, Math.min(180, (widths.sort((a, b) => a - b)[Math.floor(widths.length / 2)] || 320) * 0.35));
    const padding = 40, top = 76;
    for (const group of groups) {
        const children = nodes.filter(node => node.parentNode === group.id);
        if (!selected(group.id)) {
            result.set(group.id, {
                position: {...group.position},
                width: Number.parseFloat(group.style?.width) || Number(group.data.width) || 320,
                height: Number.parseFloat(group.style?.height) || Number(group.data.height) || 200
            });
            continue;
        }
        const forced = !!options.force && selected(group.id);
        const occupied: Box[] = children.filter(pinned).map(node => ({...node.position, ...agentNodeSize(node)}));
        const ordered = group.data.agentSection === 'assets' ? orderedAssets(children) : [...children].sort((a, b) => Number(a.data.shotNumber || 0) - Number(b.data.shotNumber || 0));
        const assetColumns = balancedColumns(ordered.length);
        const columns = group.data.agentSection === 'shots' ? ['shot', 'image', 'video'] : group.data.agentSection === 'assets' ? Array.from({length: assetColumns}, (_, i) => `asset-${i}`) : ['all'];
        const minColumnWidth = group.data.agentSection === 'assets' ? 160 : 280;
        const columnWidths = columns.map((kind, column) => Math.max(minColumnWidth, ...ordered.filter((node, index) => group.data.agentSection === 'assets' ? index % assetColumns === column : kind === 'all' || node.data.agentKind === kind).map(node => agentNodeSize(node).width)));
        const groupGap = group.data.agentSection === 'assets' ? Math.min(gap, 32) : gap;
        const columnX = columns.map((_, i) => padding + columnWidths.slice(0, i).reduce((a, b) => a + b, 0) + i * groupGap);
        const rows: LayoutNode[][] = [];
        for (let index = 0; index < ordered.length; index++) {
            const node = ordered[index]!;
            if (group.data.agentSection === 'assets') {
                const rowIndex = Math.floor(index / assetColumns);
                (rows[rowIndex] ||= []).push(node);
                continue;
            }
            const row = group.data.agentSection === 'shots' && node.data.shotId ? rows.find(row => row[0]?.data.shotId === node.data.shotId) : undefined;
            if (row) row.push(node); else rows.push([node]);
        }
        let cursor = top;
        for (const row of rows) {
            let bottom = cursor;
            for (const node of row) {
                const size = agentNodeSize(node);
                if (pinned(node)) continue;
                const column = group.data.agentSection === 'assets' ? row.indexOf(node) : Math.max(0, columns.indexOf(node.data.agentKind));
                const existing = node.data.layoutVersion === agentLayoutVersion && !forced;
                const preserveExisting = existing && group.data.agentSection !== 'assets';
                const desired = {
                    x: preserveExisting ? Math.max(columnX[column]!, node.position.x) : columnX[column]!,
                    y: preserveExisting ? Math.max(cursor, node.position.y) : cursor
                };
                const position = freePosition(desired, size, occupied, groupGap);
                occupied.push({...position, ...size});
                result.set(node.id, {position});
                bottom = Math.max(bottom, position.y + size.height);
            }
            cursor = bottom + groupGap;
        }
        const expandedWidth = Math.max(380, ...occupied.map(box => box.x + box.width + padding));
        const expandedHeight = Math.max(200, ...occupied.map(box => box.y + box.height + padding));
        const size = group.data.layoutCollapsed ? {
            width: Math.min(520, expandedWidth),
            height: 112
        } : {width: expandedWidth, height: expandedHeight};
        sizes.set(group.id, size);
        result.set(group.id, {position: {...group.position}, ...size});
    }
    const occupied: Box[] = nodes.filter(node => !node.parentNode && !groups.includes(node)).map(node => ({
        ...node.position,
        ...(node.type === 'canvasGroup' ? {
            width: Number.parseFloat(node.style?.width) || node.data.width || 320,
            height: Number.parseFloat(node.style?.height) || node.data.height || 200
        } : agentNodeSize(node))
    }));
    for (const group of groups.filter(group => !selected(group.id) || groupPinned(group))) occupied.push({
        ...group.position, ...(sizes.get(group.id) || {
            width: Number.parseFloat(group.style?.width) || Number(group.data.width) || 320,
            height: Number.parseFloat(group.style?.height) || Number(group.data.height) || 200
        })
    });
    const sections: LayoutSection[] = ['inputs', 'assets', 'shots', 'film'];
    let x = -800;
    for (const section of sections) {
        const members = groups.filter(group => group.data.agentSection === section && selected(group.id));
        let y = 0;
        for (const group of members) {
            const size = sizes.get(group.id)!;
            const existing = group.data.layoutVersion === agentLayoutVersion && !(options.force && selected(group.id));
            const position = options.groupIds ? {...group.position} : groupPinned(group) ? {...group.position} : freePosition({
                x: existing ? Math.max(x, group.position.x) : x,
                y: existing ? Math.max(y, group.position.y) : y
            }, size, occupied, gap * 1.5);
            if (!groupPinned(group)) occupied.push({...position, ...size});
            result.set(group.id, {position, ...size});
            y = Math.max(y, position.y + size.height + gap * 1.5);
        }
        if (members.length) x = Math.max(x, ...members.map(group => result.get(group.id)!.position.x + sizes.get(group.id)!.width)) + gap * 2;
    }
    return result;
}

export function agentVisibility(nodes: LayoutNode[], onlyProblems = false) {
    const problems = nodes.filter(node => node.data.status === 'failed' || node.data.needsUpdate);
    const shots = new Set(problems.map(node => node.data.shotId).filter(Boolean));
    const visible = new Set(nodes.filter(node => !onlyProblems || !node.data.agentManaged || problems.includes(node) || shots.has(node.data.shotId)).map(node => node.id));
    for (const group of nodes.filter(node => node.data.agentSection)) {
        if (onlyProblems && !nodes.some(node => node.parentNode === group.id && visible.has(node.id))) visible.delete(group.id); else visible.add(group.id);
        if (group.data.layoutCollapsed) for (const child of nodes.filter(node => node.parentNode === group.id)) visible.delete(child.id);
    }
    return visible;
}
