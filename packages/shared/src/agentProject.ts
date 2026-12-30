export type AgentGoal = 'plan' | 'images' | 'video' | 'film';
export type AgentExecutionMode = 'plan' | 'staged' | 'auto';
export type AgentSettings = {
    text: string; image: string; video: string; ratio: '16:9' | '9:16' | '1:1' | '4:3' | '3:4';
    imageResolution: string; videoResolution: string;
    videoFit?: import('./videoPresentation').VideoFit;
    imageRatio: '1:1' | '16:9' | '9:16' | '3:2' | '2:3' | '4:3' | '3:4'; useImages: boolean;
    imageUnderstanding: 'auto' | 'required' | 'off'; textTimeoutSeconds: number;
    mode: 'auto' | 'staged'; executionMode?: AgentExecutionMode; maxTasks: number; targetDuration: number;
    durationMode?: 'approximate' | 'strict'; durationMin?: number; durationMax?: number;
};
export const defaultAgentSettings = (): AgentSettings => ({
    text: '',
    image: '',
    video: '',
    ratio: '16:9',
    imageRatio: '16:9',
    imageResolution: 'model-default',
    videoResolution: 'model-default',
    videoFit: 'cover',
    useImages: true,
    imageUnderstanding: 'auto',
    textTimeoutSeconds: 300,
    mode: 'auto',
    executionMode: 'plan',
    maxTasks: 48,
    targetDuration: 0,
    durationMode: 'approximate',
    durationMin: 0,
    durationMax: 0
});
export type AgentReference = {
    id: string;
    name: string;
    kind: 'image' | 'text';
    url: string;
    text?: string;
    mimeType?: string;
    assetId?: string;
    jobId?: string;
    observed?: boolean;
    removedAt?: number;
    sourceCanvasId?: string;
    sourceNodeId?: string;
    sourceMissing?: boolean;
    sourceChanged?: boolean;
    sourcePath?: string;
    sourceRevision?: string;
    explicitOnly?: boolean
};
export type AgentReferenceSnapshot = Pick<AgentReference, 'id' | 'name' | 'kind' | 'url' | 'text' | 'mimeType' | 'sourcePath' | 'sourceRevision' | 'sourceCanvasId' | 'sourceNodeId'>;
export type AgentReview = { status: 'pending' | 'approved' | 'changes_requested'; notes?: string; taskId?: string };
export type AgentReviewRecord = AgentReview & { kind: 'asset' | 'image' | 'video'; createdAt: number };
export type AgentAsset = {
    id: string;
    kind: 'character' | 'look' | 'view' | 'scene' | 'prop' | 'product';
    title: string;
    prompt: string;
    modelId?: string;
    referenceIds: string[];
    parentId?: string;
    adoptedReferenceId?: string;
    imageResolution?: string;
    imageRatio?: AgentSettings['imageRatio'];
    locked: boolean;
    /** A look belongs to a character; a view belongs to its exact look, character, product, prop, or scene version. */
    storyPhase?: string;
    clothing?: string;
    hairMakeup?: string;
    accessories?: string;
    designRationale?: string;
    viewAngle?: 'front' | 'side' | 'back' | 'face' | 'detail' | 'triptych' | 'other';
    review?: AgentReview;
    reviewHistory?: AgentReviewRecord[]
};
export type AgentCharacterLook = { characterId: string; lookId: string; viewIds?: string[] };
export type AgentShot = {
    id: string; title: string; scene: string; script: string; prompt: string; duration: number;
    imagePrompt?: string; videoPrompt?: string; imageModelId?: string; videoModelId?: string;
    imageRatio?: AgentSettings['imageRatio']; videoRatio?: AgentSettings['ratio'];
    framing?: import('./videoPresentation').VideoFraming; imageResolution?: string; videoResolution?: string;
    camera: string; narration: string; subtitle: string; assetIds: string[]; referenceIds: string[]; locked: boolean;
    characterLooks?: AgentCharacterLook[];
    /** Storyboard image and video are reviewed against their own adopted versions. */
    imageReview?: AgentReview; review?: AgentReview; reviewHistory?: AgentReviewRecord[]
};
export type AgentArtifacts = {
    title: string; script: string; characters: string; setting: string; style: string;
    assets: AgentAsset[]; shots: AgentShot[]; output: { width: number; height: number; fps: number }
};
export type AgentMessage = {
    id: string;
    role: 'user' | 'assistant';
    text: string;
    attachmentIds?: string[];
    modelName?: string;
    referenceIds?: string[];
    inputSignature?: string;
    inputNote?: string;
    errorCode?: string;
    scope?: string;
    createdAt: number;
    conversationId?: string;
    canvasId?: string;
    proposalId?: string;
    referenceSnapshots?: AgentReferenceSnapshot[]
};
export type AgentConversation = { id: string; title: string; createdAt: number; updatedAt: number };
export type AgentTask = {
    id: string;
    targetId: string;
    kind: 'asset' | 'image' | 'video';
    signature: string;
    nodeId: string;
    requestId: string;
    modelId: string;
    modelName: string;
    modelSignature: string;
    prompt: string;
    params: Record<string, unknown>;
    references: AgentReference[];
    status: string;
    jobId?: string;
    url?: string;
    error?: string;
    createdAt: number;
    runStartedAt?: number;
    elapsedMs?: number;
    finishedAt?: number;
    metadata?: import('./videoPresentation').MediaMetadata;
    firstFrameInfo?: import('./videoPresentation').FirstFrameInfo;
    runId?: string;
    conversationId?: string;
    canvasId?: string;
    targetTitle?: string;
    canvasAvailable?: boolean;
    targetAvailable?: boolean;
    targetLocked?: boolean;
    selected?: boolean;
    needsUpdate?: boolean;
    versions?: Array<{
        id: string;
        url: string;
        createdAt: number;
        elapsedMs?: number;
        finishedAt?: number;
        params?: Record<string, unknown>;
        firstFrameInfo?: import('./videoPresentation').FirstFrameInfo;
        metadata?: import('./videoPresentation').MediaMetadata
    }>;
};
export type AgentBatchTarget = {
    targetId: string;
    title: string;
    locked: boolean;
    uncertain: boolean;
    selectedTaskId?: string;
    needsUpdate: boolean;
    current: boolean;
    dependencyError?: string;
    impact: string[];
    action: 'locked' | 'uncertain' | 'blocked' | 'reuse' | 'generate'
};
export type AgentBatchPreview = {
    revision: number;
    canvasId: string;
    kind: 'image' | 'video';
    targetIds: string[];
    targets: AgentBatchTarget[];
    canApply: boolean;
    generateCount: number;
    reuseCount: number;
    maxTasks: number;
    limitExceeded: boolean
};
export type AgentRun = {
    id: string;
    status: 'queued' | 'planning' | 'running' | 'paused' | 'failed' | 'done';
    attemptId?: string;
    controlRevision?: number;
    controlReceipts?: {
        requestId: string;
        action: 'stop' | 'resume' | 'confirm';
        fingerprint: string;
        result: 'stopped' | 'resumed' | 'confirmed';
        controlRevision: number;
        attemptId: string | null;
        createdAt: number
    }[];
    phase: 'planning' | 'assets' | 'images' | 'video' | 'film';
    goal: AgentGoal;
    message: string;
    scopeShotId?: string;
    conversationId?: string;
    canvasId?: string;
    executionMode?: AgentExecutionMode;
    settings?: AgentSettings;
    canvasRevision?: string;
    canvasContext?: AgentCanvasContext;
    delivery?: 'draft' | 'reviewed';
    attachmentIds?: string[];
    referenceIds?: string[];
    referenceSnapshots?: AgentReferenceSnapshot[];
    error?: string;
    errorCode?: string;
    startedAt: number;
    attemptStartedAt?: number;
    finishedAt?: number;
    taskCount: number;
    planned: boolean;
    only?: { kind: AgentTask['kind']; targetId: string };
    batch?: { kind: 'image' | 'video'; targetIds: string[] };
    skillReads?: AgentSkillRead[];
    loop?: AgentLoopProgress;
    toolDriven?: boolean;
    operations?: AgentOperation[];
    checkpoints?: AgentCheckpoint[];
    confirmationInvalidated?: boolean;
    filmSignature?: string;
    filmCreatedAt?: number
};
export type AgentStage = AgentRun['phase'];
export type AgentOperation = {
    id: string; tool: string; signature: string; status: 'running' | 'done' | 'failed' | 'interrupted';
    input?: Record<string, unknown>; result?: unknown; errorCode?: string; createdAt: number; updatedAt: number
};
export type AgentCheckpoint = {
    id?: string;
    stage: AgentStage;
    revision: number;
    signature: string;
    status: 'awaiting_confirmation' | 'confirmed' | 'delivered';
    summary: string;
    createdAt: number;
    confirmedAt?: number
};
export type AgentLoopProgress = {
    attemptId: string; status: 'running' | 'done' | 'failed' | 'cancelled' | 'yielded';
    rounds: number; toolCalls: number; maxRounds: number; maxToolCalls: number; startedAt: number; errorCode?: string
};
export type AgentSkillRead = { name: string; path: string; version: string; sha256: string };
export type AgentValidationIssue = { path: string; code: string; message: string };
export type AgentRuntimeEvent = {
    id: string; runId: string; callId: string; tool: string;
    type: 'tool.started' | 'tool.completed' | 'tool.failed' | 'tool.cancelled'; createdAt: number; errorCode?: string;
    title?: string; modelCallId?: string; attemptId?: string; validationIssues?: AgentValidationIssue[]
};
export type AgentRemovalTarget = { kind: 'shot' | 'asset' | 'reference'; id: string };
export type AgentRemoval = {
    requestId: string;
    signature: string;
    targets: AgentRemovalTarget[];
    revision: number;
    createdAt: number
};
export type AgentCanvasContext = {
    name: string;
    nodes: Array<{ id: string; type: string; data: Record<string, unknown> }>;
    edges: Array<{ source: string; target: string; sourceHandle?: string; targetHandle?: string }>
};
export type AgentCanvasPatch = {
    nodeId: string;
    changes: Partial<Record<'label' | 'text' | 'script' | 'prompt' | 'camera' | 'transition' | 'storyBeat' | 'action' | 'endState', string>> & {
        assetIds?: string[];
        characterLooks?: AgentCharacterLook[]
    }
};
export type AgentProposalChange = { targetId: string; title: string; field: string; before: string; after: string };
export type AgentProposal = {
    id: string; runId: string; conversationId: string; canvasId: string; scopeShotId?: string;
    kind: 'artifacts' | 'canvas'; status: 'pending' | 'applied' | 'discarded'; createdAt: number; appliedAt?: number;
    baseArtifacts: string; canvasRevision: string; settings: AgentSettings; goal: AgentGoal;
    artifacts?: AgentArtifacts; patches?: AgentCanvasPatch[]; changes: AgentProposalChange[];
    requestId?: string; applyMode?: 'apply' | 'staged' | 'auto'
};
export type AgentWorkspace = Pick<AgentState, 'canvasId' | 'artifacts' | 'tasks' | 'selections' | 'run' | 'filmNeedsUpdate' | 'filmDraft' | 'removals' | 'canvasMode' | 'canvasPublished'>;
export type AgentState = {
    version: 1;
    projectId: string;
    canvasId: string;
    revision: number;
    settings: AgentSettings;
    storage?: { storageId: string; stateRevision: number; commitId: string };
    mirrorPending?: boolean;
    canvasCommandReceipts?: string[];
    controlReceipt?: NonNullable<AgentRun['controlReceipts']>[number];
    artifacts: AgentArtifacts;
    references: AgentReference[];
    messages: AgentMessage[];
    tasks: AgentTask[];
    selections: Record<string, string>;
    run?: AgentRun;
    updatedAt: number;
    removals?: AgentRemoval[];
    filmNeedsUpdate?: boolean;
    filmDraft?: boolean;
    runtime?: { version: 1; events: AgentRuntimeEvent[]; droppedEvents: number }
} & AssistantStateFields;
// The active production workspace remains compatible with existing media services.
// Other canvases are parked here; opening a canvas never switches a running job.
export type AssistantStateFields = {
    assistantVersion?: 1;
    conversation?: { id: string; title: string };
    conversations?: AgentConversation[];
    canvasMode?: 'managed' | 'canvas';
    canvasPublished?: boolean;
    workspaces?: Record<string, AgentWorkspace>;
    proposals?: AgentProposal[];
    runs?: AgentRun[];
    archivedTasks?: AgentTask[];
    conversationTasks?: AgentTask[];
    activeRun?: AgentRun;
    activeTasks?: AgentTask[];
    staleTargets?: string[];
    resolvedTextModel?: { id: string; name: string };
    modelError?: string
};
export type AgentCreationInput = {
    requestId: string;
    directory: string;
    name: string;
    prompt: string;
    attachmentIds: string[];
    settings: AgentSettings
};
// IDs also become Windows directory names. Keep them short, stable and ASCII.
export const agentNodeId = (kind: string, id: string) => {
    const digest = [0x811c9dc5, 0x9e3779b9, 0x85ebca6b, 0xc2b2ae35].map(seed => {
        let value = seed;
        for (let i = 0; i < id.length; i++) value = Math.imul(value ^ id.charCodeAt(i), 16777619);
        return (value >>> 0).toString(16).padStart(8, '0');
    }).join('');
    return `agent-${kind}-${digest}`;
};
export const agentRunning = (state?: AgentState) => !!state && [state.run, state.activeRun].some(run => run && ['queued', 'planning', 'running'].includes(run.status));

/** Keep a removed target's generated image on the canvas only while another item still references it. */
export function agentSourceReferences(state: AgentState) {
    const used = new Set([...state.artifacts.assets.flatMap(asset => [...asset.referenceIds, ...(asset.adoptedReferenceId ? [asset.adoptedReferenceId] : [])]),
        ...state.artifacts.shots.flatMap(shot => shot.referenceIds)]);
    return state.references.filter(ref => !ref.removedAt && !ref.explicitOnly && (!ref.jobId || !state.tasks.some(task => task.jobId === ref.jobId &&
        (task.kind === 'asset' ? state.artifacts.assets : state.artifacts.shots).some(item => item.id === task.targetId)) && used.has(ref.id)));
}
