import {uiStorage, type AssistantUi} from '../../../lib/uiStorage';

let tail: Promise<unknown> = Promise.resolve();

export async function readAssistantUi(projectId: string): Promise<AssistantUi> {
    await tail;
    const saved = await uiStorage.get('h3-assistant-ui-v1');
    if (saved?.projects[projectId]) return saved.projects[projectId]!;
    const legacy = await uiStorage.get('h3-agent-draft-v1');
    return legacy?.projectId === projectId ? {draft: legacy} : {};
}

export function updateAssistantUi(projectId: string, patch: Partial<AssistantUi>) {
    const next = tail.catch(() => undefined).then(async () => {
        const saved = await uiStorage.get('h3-assistant-ui-v1') || {version: 1 as const, projects: {}};
        saved.projects[projectId] = {...saved.projects[projectId], ...patch};
        await uiStorage.set('h3-assistant-ui-v1', saved);
    });
    tail = next.catch(() => undefined);
    return next;
}
