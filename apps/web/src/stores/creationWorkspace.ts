import {computed, nextTick, onBeforeUnmount, onMounted, ref, watch} from "vue";
import {ElMessage, ElMessageBox} from "element-plus";
import {
    IconCheck,
    IconChevronDown,
    IconDevices,
    IconDots,
    IconFolder,
    IconLayoutGrid,
    IconLayoutSidebarLeftCollapse,
    IconLayoutSidebarLeftExpand,
    IconMovie,
    IconPaperclip,
    IconPhoto,
    IconSettings,
    IconSparkles,
    IconX
} from "@tabler/icons-vue";
import workspacePicker from "../components/workspace/workspacePicker.vue";
import newProjectDialog from "../components/workspace/newProjectDialog.vue";
import {IconWand} from '@tabler/icons-vue';
import agentSettingsControl from '../pages/canvas/agent/agentSettings.vue';
import {agentRequest} from '../api/agent';
import {defaultAgentSettings, type AgentCreationInput} from '@h3-video/shared/agentProject';
import projectMediaCard from "../components/project/projectMediaCard.vue";
import {listAssets} from "../api/assets";
import {uiStorage, type StudioDraft} from "../lib/uiStorage";
import imageSettings from "../pages/home/imageSettings.vue";
import videoResolutionSettings from '../pages/home/videoResolutionSettings.vue';
import canvasCreationCard from '../pages/home/canvasCreationCard.vue';
import creationAttachments from '../pages/home/creationAttachments.vue';
import {textModelSupportsImages, type CreationAttachment} from '@h3-video/shared/creationAttachments';
import {referenceError} from '@h3-video/shared/canvasInputs';
import optimizationSettings from '../pages/home/optimizationSettings.vue';
import {
    defaultOptimizationOptions,
    normalizeOptimizationOptions,
    purposeLabels,
    subjectLabels,
    styleLabels
} from '@h3-video/shared/promptOptimization';
import generationTaskButton from "../components/generation/generationTaskButton.vue";
import {
    imageCapability,
    defaultImageParams,
    imageParamsError,
    type ImageParams
} from "@h3-video/shared/imageGeneration";
import {
    createImageProject,
    createCanvasProject,
    optimizeImageDescription,
    optimizeVideoDescription,
    type ImageCreationInput,
    type CanvasCreationInput
} from "../api/workspace";
import {getModelDefaults, listModels, type ModelRecord} from "../api/workspace";
import {
    deleteProject,
    getWorkspace,
    listProjects,
    importProjectsFromDirectory,
    openProjectDirectory,
    renameProject,
    setWorkspace,
    type Project,
    type ProjectCanvas,
    type ProjectDetail,
    type WorkspaceInfo,
} from "../api/workspace";

import {useRoute, useRouter} from "vue-router";

export type WorkspaceEvents = {
    create: [payload: {
        attachments: CreationAttachment[];
        useAttachmentImages: boolean;
        name: string;
        prompt: string;
        textMode: "model" | "rules";
        textModelId: string;
        saveDirectory: string;
        videoResolution: string
    }];
    open: [project: Pick<Project, "id" | "name">];
    "open-production": [project: Pick<Project, "id" | "name">, canvasId: string];
    "open-created-canvas": [project: Pick<Project, "id" | "name">, canvasId: string, opened: (success: boolean) => void];
    "open-player": [project: Project];
    "open-settings": [category: "text" | "image" | "media"];
};

// Each main page shares one persistent creation session.
export function useCreationWorkspace(props: {
    active: boolean
}, emit: <K extends keyof WorkspaceEvents>(event: K, ...args: WorkspaceEvents[K]) => void) {


    const route = useRoute();
    const router = useRouter();
    const section = computed(() => route.meta.section as 'studio' | 'projects' | 'assets' | undefined);

    function showSection(value: 'studio' | 'projects' | 'assets') {
        narrowExpanded.value = false;
        void router.push({
            name: value === 'studio' ? 'home' : value === 'projects' ? 'project' : 'assets',
            query: route.query
        });
    }

    const projects = ref<Project[]>([]);
    const assetCount = ref(0);
    const navigationItems = computed(() => [
        {id: 'studio' as const, label: '创作台', icon: IconSparkles, count: undefined},
        {id: 'projects' as const, label: '项目', icon: IconLayoutGrid, count: projects.value.length},
        {id: 'assets' as const, label: '素材库', icon: IconPhoto, count: assetCount.value},
    ]);
    const narrowQuery = window.matchMedia('(max-width: 900px)');
    const narrowScreen = ref(narrowQuery.matches);
    const narrowExpanded = ref(false);
    const savedSidebarCollapsed = ref(false);
    const sidebarReady = ref(false);
    const sidebarAnimated = ref(false);
    const sidebarCollapsed = computed(() => narrowScreen.value ? !narrowExpanded.value : savedSidebarCollapsed.value);

    function updateSidebarViewport() {
        sidebarAnimated.value = true;
        narrowScreen.value = narrowQuery.matches;
        narrowExpanded.value = false;
    }

    function toggleSidebar() {
        sidebarAnimated.value = true;
        moreOpen.value = false;
        if (narrowScreen.value) {
            narrowExpanded.value = !narrowExpanded.value;
            return;
        }
        savedSidebarCollapsed.value = !savedSidebarCollapsed.value;
        void uiStorage.set('h3-home-layout-v1', {version: 1, sidebarCollapsed: savedSidebarCollapsed.value})
            .catch(() => ElMessage.error('侧栏状态保存失败，请重试'));
    }

    function closeSidebarOnEscape(event: KeyboardEvent) {
        if (event.key === 'Escape') {
            narrowExpanded.value = false;
            moreOpen.value = false;
        }
    }

    onMounted(async () => {
        narrowQuery.addEventListener('change', updateSidebarViewport);
        window.addEventListener('keydown', closeSidebarOnEscape);
        try {
            savedSidebarCollapsed.value = (await uiStorage.get('h3-home-layout-v1'))?.sidebarCollapsed ?? false;
        } catch {
            ElMessage.warning('侧栏状态恢复失败，暂使用默认布局');
        } finally {
            sidebarReady.value = true;
        }
    });
    onBeforeUnmount(() => {
        narrowQuery.removeEventListener('change', updateSidebarViewport);
        window.removeEventListener('keydown', closeSidebarOnEscape);
    });
    const workspace = ref<WorkspaceInfo>();
    const saveDirectory = computed(() => workspace.value?.root || "");
    const workspaceUpdating = ref(false);
    let workspaceVersion = 0;
    const prompt = ref("");
    const attachments = ref<CreationAttachment[]>([]);
    const attachmentsRef = ref<InstanceType<typeof creationAttachments>>();
    const attachmentsBusy = ref(false);
    const useAttachmentImages = ref(true);
    const studioReadyState = ref(false);
    const draggingAttachments = ref(false);

    function dragAttachments(event: DragEvent) {
        if (!event.dataTransfer?.types.includes('Files')) return;
        event.preventDefault();
        if (!creating.value && !imageCreation.value && studioReadyState.value) draggingAttachments.value = true;
    }

    function leaveAttachments(event: DragEvent) {
        if (!(event.relatedTarget instanceof Node) || !(event.currentTarget as HTMLElement).contains(event.relatedTarget)) draggingAttachments.value = false;
    }

    function dropAttachments(event: DragEvent) {
        draggingAttachments.value = false;
        if (!event.dataTransfer?.types.includes('Files')) return;
        event.preventDefault();
        if (event.dataTransfer) attachmentsRef.value?.drop(event.dataTransfer);
    }

    function resetAttachmentDrag() {
        draggingAttachments.value = false;
    }

    onMounted(() => {
        window.addEventListener('dragend', resetAttachmentDrag);
        window.addEventListener('drop', resetAttachmentDrag);
        window.addEventListener('blur', resetAttachmentDrag);
    });
    onBeforeUnmount(() => {
        window.removeEventListener('dragend', resetAttachmentDrag);
        window.removeEventListener('drop', resetAttachmentDrag);
        window.removeEventListener('blur', resetAttachmentDrag);
    });
    const attachmentModelError = computed(() => {
        const count = useAttachmentImages.value ? attachments.value.filter(file => file.kind === 'image').length : 0;
        if (!count || generationType.value === 'agent') return '';
        if (generationType.value === 'video') return textModelSupportsImages(selectedScriptModel.value) ? '' : '当前文字模型不支持识图，请选择支持识图的模型';
        const model = imageModels.value.find(item => item.id === imageModelId.value);
        const route = model?.routes.find(item => item.enabled && item.taskType === 'image');
        return model && route ? referenceError(route.adapterType, model.modelKey, 'image', count) : '请选择支持参考图的生图模型';
    });
    const textChoice = ref("");
    const generationType = ref<'video' | 'image' | 'agent'>('video');
    const creationEntry = ref<'conversation' | 'canvas'>('conversation');
    const entryReady = ref(false);
    const canvasCreation = ref<CanvasCreationInput | null>(null);
    const canvasError = ref('');

    function persistEntry() {
        return uiStorage.set('h3-studio-entry-v1', {
            version: 1,
            mode: creationEntry.value,
            creation: canvasCreation.value
        });
    }

    function selectCreationEntry(mode: 'conversation' | 'canvas') {
        if (creating.value || !entryReady.value) return;
        modelPopoverRef.value?.hide();
        creationEntry.value = mode;
        void persistEntry().catch(error => {
            canvasError.value = error.message;
            ElMessage.error('创作方式保存失败，请重试');
        });
    }

    function onEntryKeydown(event: KeyboardEvent) {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || creating.value || !entryReady.value) return;
        event.preventDefault();
        const next = event.key === 'Home' ? 'conversation' : event.key === 'End' ? 'canvas' : creationEntry.value === 'canvas' ? 'conversation' : 'canvas';
        selectCreationEntry(next);
        void nextTick(() => document.getElementById(next + '-entry-tab')?.focus());
    }

    onMounted(async () => {
        try {
            const saved = await uiStorage.get('h3-studio-entry-v1');
            if (saved) {
                creationEntry.value = saved.mode;
                canvasCreation.value = saved.creation;
            }
            entryReady.value = true;
        } catch (error) {
            canvasError.value = error instanceof Error ? error.message : '恢复画布创作状态失败，请刷新后重试';
            ElMessage.error(canvasError.value);
        }
    });
    const creationCopy = computed(() => creationEntry.value === 'canvas' ? {
        headline: '从画布开始创作',
        description: '自由组织文字、图片和视频，让想法在画布中展开。',
        placeholder: '', optimizationHint: '',
    } : generationType.value === 'agent' ? {
        headline: '让想法在画布中成形',
        description: '说出目标，添加资料，让 Agent 组织素材、分镜并推进制作。',
        placeholder: '描述你想完成的作品，也可以上传剧本、图片或 JSON……',
        optimizationHint: '补充作品目标、叙事和限制条件，保留原始需求。'
    } : generationType.value === 'image' ? {
        headline: '让灵感看得见',
        description: '描述主体、场景与风格，创作你想要的画面。',
        placeholder: '描述你想要的主体、环境和风格……',
        optimizationHint: '根据你的想法，补充构图、光影与风格细节。',
    } : {
        headline: '让灵感动起来',
        description: '从一个场景或故事开始，规划分镜，创作你的视频。',
        placeholder: '描述你想拍的场景、动作和镜头……',
        optimizationHint: '根据你的想法，补充动作、镜头与画面细节。',
    });
    const agentSettings = ref(defaultAgentSettings());
    const agentCreation = ref<AgentCreationInput | null>(null);
    const modeLabel = computed(() => ({
        video: '视频生成',
        image: '图片生成',
        agent: 'Agent 模式'
    })[generationType.value]);
    const creationModeOpen = ref(false);

    function selectGenerationType(mode: 'video' | 'image' | 'agent') {
        if (creating.value || imageCreation.value || agentCreation.value) return;
        if (generationType.value !== mode) discardOptimization();
        generationType.value = mode;
    }

    const imageModels = ref<ModelRecord[]>([]);
    const imageModelId = ref('');
    const paramsByModel = ref<Record<string, ImageParams>>({});
    const imageParams = ref<ImageParams>({ratio: '1:1', resolution: '720p', count: 1, background: 'auto'});
    const videoResolution = ref('720p');
    const originalPrompt = ref('');
    const suggestion = ref<StudioDraft['suggestion']>(null);
    const imageCreation = ref<ImageCreationInput | null>(null);
    const optimizing = ref(false);
    const optimizationOptions = ref(defaultOptimizationOptions());
    const optimizationSettingsOpen = ref(false);
    const optimizationError = ref('');
    let studioReady = false;
    let optimizationId = 0;
    const studioDraftId = crypto.randomUUID();
    const optimizationContext = () => JSON.stringify({
        prompt: prompt.value, model: textChoice.value, type: generationType.value,
        attachments: attachments.value.map(file => file.id), useAttachmentImages: useAttachmentImages.value,
        options: optimizationOptions.value,
        ...(generationType.value === 'image' ? {
            ratio: imageParams.value.ratio,
            background: imageParams.value.background
        } : {})
    });
    const suggestionStale = computed(() => !!suggestion.value && suggestion.value.context !== optimizationContext());

    function persistStudio() {
        return uiStorage.set('h3-studio-draft-v1', {
            version: 1,
            draftId: studioDraftId,
            prompt: prompt.value,
            generationType: generationType.value,
            textChoice: textChoice.value,
            attachments: attachments.value,
            useAttachmentImages: useAttachmentImages.value,
            agentSettings: agentSettings.value,
            agentCreation: agentCreation.value,
            imageModelId: imageModelId.value,
            params: imageParams.value,
            paramsByModel: paramsByModel.value,
            videoResolution: videoResolution.value,
            originalPrompt: originalPrompt.value,
            suggestion: suggestion.value,
            creation: imageCreation.value,
            optimizationOptions: optimizationOptions.value
        });
    }

    watch([prompt, attachments, useAttachmentImages, generationType, textChoice, imageModelId, imageParams, videoResolution, originalPrompt, suggestion, imageCreation, optimizationOptions, agentSettings, agentCreation], () => {
        if (imageModelId.value) paramsByModel.value[imageModelId.value] = {...imageParams.value};
        if (studioReady) void persistStudio().catch(error => {
            errorMessage.value = error.message;
        });
    }, {deep: true});

    async function optimizeDescription() {
        if (optimizing.value || creating.value || imageCreation.value || agentCreation.value || attachmentsBusy.value || !prompt.value.trim()) return;
        const model = generationType.value === 'agent' ? textModels.value.find(m => m.id === agentSettings.value.text) || textModels.value.find(m => m.routes.some(r => r.enabled && ['openai-chat', 'anthropic-messages'].includes(r.adapterType))) : textModels.value.find(m => m.id === textChoice.value);
        if (useAttachmentImages.value && attachments.value.some(file => file.kind === 'image') && !textModelSupportsImages(model)) return void ElMessage.warning('当前文字模型不支持识图，请更换模型或关闭「使用图片参考」');
        if (!model || !model.routes.some(r => r.enabled && r.taskType === 'text' && ['openai-chat', 'anthropic-messages'].includes(r.adapterType))) {
            ElMessage.warning('请在下方选择支持文本优化的大模型，本地规则与专用分镜服务不能优化描述');
            return;
        }
        const id = ++optimizationId;
        const context = optimizationContext();
        optimizing.value = true;
        optimizationError.value = '';
        suggestion.value = null;
        try {
            const input = {
                attachmentIds: attachments.value.map(file => file.id),
                useAttachmentImages: useAttachmentImages.value,
                prompt: prompt.value.trim(),
                textModelId: model.id,
                options: {...optimizationOptions.value, subjects: [...optimizationOptions.value.subjects]}
            };
            const result = generationType.value !== 'image'
                ? await optimizeVideoDescription(input)
                : await optimizeImageDescription({
                    ...input,
                    ratio: imageParams.value.ratio,
                    background: imageParams.value.background
                });
            if (id === optimizationId) suggestion.value = {...result, context};
        } catch (error) {
            if (id === optimizationId) {
                optimizationError.value = error instanceof Error ? error.message : '优化失败，请重试';
                ElMessage.error(optimizationError.value);
            }
        } finally {
            if (id === optimizationId) optimizing.value = false;
        }
    }

    function adoptSuggestion() {
        if (!suggestion.value || suggestionStale.value || creating.value || imageCreation.value || agentCreation.value) return;
        originalPrompt.value = prompt.value;
        prompt.value = suggestion.value.prompt;
        discardOptimization();
    }

    function discardOptimization() {
        optimizationId++;
        optimizing.value = false;
        suggestion.value = null;
        optimizationError.value = '';
    }

    function adjustOptimizationProfile() {
        if (!suggestion.value?.optimization) return;
        const profile = suggestion.value.optimization.profile;
        optimizationOptions.value = {...optimizationOptions.value, ...profile, subjects: [...profile.subjects]};
        optimizationSettingsOpen.value = true;
    }

    function restoreOriginalPrompt() {
        prompt.value = originalPrompt.value;
        originalPrompt.value = '';
        discardOptimization();
    }

    let scriptChoiceWasPicked = false;
    const textModels = ref<ModelRecord[]>([]);
    const promptEl = ref<HTMLTextAreaElement>();
    const modelPopoverRef = ref<{ hide: () => void }>();

    function modelLabel(model: ModelRecord) {
        return (model.location === "local" ? "本地" : "云端") + " · " + model.providerName + " · " + model.displayName;
    }

    const scriptChoices = computed(() => [
        {value: "rules", label: "本地规则", tag: "不调用模型", full: "本地规则（不调用模型）"},
        ...textModels.value.map((model) => ({
            value: model.id,
            label: model.displayName,
            tag: model.location === "local" ? "本地" : "云端",
            full: modelLabel(model),
        })),
    ]);
    const selectedScriptModel = computed(() => textModels.value.find((model) => model.id === textChoice.value));
    const scriptModelLabel = computed(() => scriptChoices.value.find((item) => item.value === textChoice.value)?.label ?? (textChoice.value ? "模型不可用，请重新选择" : "选择文本模型"));
    const scriptModelTitle = computed(() => selectedScriptModel.value ? modelLabel(selectedScriptModel.value) : "脚本模型：决定分镜规划与镜头脚本");
    const scriptModelIsRemote = computed(() => !!selectedScriptModel.value && selectedScriptModel.value.location !== "local");

    function pickScriptModel(value: string) {
        scriptChoiceWasPicked = true;
        textChoice.value = value;
        modelPopoverRef.value?.hide();
    }

    function focusComposer(event: MouseEvent) {
        const target = event.target as HTMLElement | null;
        if (target?.closest("button, textarea, select, input, a, .el-popper")) return;
        promptEl.value?.focus();
    }

    async function loadTextModels() {
        try {
            const [models, defaults, images] = await Promise.all([listModels("text", true), getModelDefaults(), listModels('image', true)]);
            textModels.value = models;
            imageModels.value = images;
            if (!imageModelId.value) {
                imageModelId.value = defaults.image;
                imageParams.value = defaultImageParams(imageCapability(images.find(m => m.id === defaults.image)));
            }
            if (!scriptChoiceWasPicked) textChoice.value = defaults.textMode === "rules" ? "rules" : defaults.text;
        } catch {
            if (!textChoice.value) textChoice.value = "rules";
        }
    }

    onMounted(async () => {
        try {
            const draft = await uiStorage.get('h3-studio-draft-v1');
            if (draft?.version === 1 && draft.params) {
                prompt.value = draft.prompt;
                generationType.value = draft.generationType;
                textChoice.value = draft.textChoice;
                scriptChoiceWasPicked = !!draft.textChoice;
                imageModelId.value = draft.imageModelId;
                imageParams.value = draft.params;
                originalPrompt.value = draft.originalPrompt;
                suggestion.value = draft.suggestion;
                imageCreation.value = draft.creation;
                videoResolution.value = draft.videoResolution || '720p';
                paramsByModel.value = draft.paramsByModel || {};
                optimizationOptions.value = normalizeOptimizationOptions(draft.optimizationOptions);
                agentSettings.value = {...defaultAgentSettings(), ...draft.agentSettings};
                agentCreation.value = draft.agentCreation || null;
                attachments.value = draft.attachments || [];
                useAttachmentImages.value = draft.useAttachmentImages !== false;
            }
            await loadTextModels();
            studioReady = true;
            studioReadyState.value = true;
        } catch (error) {
            errorMessage.value = error instanceof Error ? error.message : '恢复草稿失败';
        }
        window.addEventListener("model-settings-changed", loadTextModels);
    });
    onBeforeUnmount(() => window.removeEventListener("model-settings-changed", loadTextModels));
    const loading = ref(true);
    const creating = ref(false);
    const errorMessage = ref("");
    const pickerVisible = ref(false);
    const pickerMode = ref<"workspace" | "project" | "batch" | "canvas">("workspace");
    const createVisible = ref(false);
    const createNameHint = ref("");
    const pickerRef = ref<InstanceType<typeof workspacePicker>>();
    const moreMenuRef = ref<HTMLElement>();
    const moreOpen = ref(false);
    const pickerTitle = computed(() => pickerMode.value === "project" ? "打开已有项目" : pickerMode.value === "batch" ? "扫描并导入项目" : "选择工作目录");
    const sectionLabel = computed(() => ({
        studio: "创作台",
        projects: "项目",
        assets: "素材库"
    })[section.value || "studio"]);
    const refreshTimer = ref<ReturnType<typeof setInterval>>();
    let loadVersion = 0;

    function openProject(project: Project) {
        emit("open", project);
    }

    function openMedia(project: Project) {
        if (project.media?.isFinal) emit("open-player", project);
        else if (project.agent) emit('open', project);
        else openProductionCanvas(project, project.media?.canvasId || project.production?.canvasId);
    }

    function openProductionCanvas(project: Project, canvasId?: string) {
        if (canvasId) emit("open-production", project, canvasId);
        else emit("open", project);
    }

    function openSettings(category: "text" | "image" | "media") {
        moreOpen.value = false;
        emit("open-settings", category);
    }

    function closeMoreMenuOnOutside(event: PointerEvent) {
        if (!moreMenuRef.value?.contains(event.target as Node)) moreOpen.value = false;
    }

    async function load(background = false) {
        const version = ++loadVersion;
        const workspaceReadVersion = workspaceVersion;
        if (!background) loading.value = true;
        try {
            const [workspaceInfo, projectList] = await Promise.all([getWorkspace(), listProjects()]);
            if (version !== loadVersion) return;
            if (workspaceReadVersion === workspaceVersion && !workspaceUpdating.value) workspace.value = workspaceInfo;
            projects.value = projectList;
            errorMessage.value = "";
        } catch (error) {
            if (version === loadVersion) errorMessage.value = error instanceof Error ? error.message : "读取项目列表失败";
        } finally {
            if (!background) loading.value = false;
        }
        if (!background) void loadAssetCount();
    }

    async function loadAssetCount() {
        try {
            const data = await listAssets();
            assetCount.value = countFiles(data.entries);
        } catch {
            /* 素材库读取失败不影响创作台 */
        }
    }

    function countFiles(items: { type: string; children?: unknown[] }[]): number {
        return items.reduce(
            (total, item) =>
                total + (item.type === "file" ? 1 : countFiles((item.children ?? []) as {
                    type: string;
                    children?: unknown[]
                }[])),
            0,
        );
    }

    let openingPicker = false;

    async function openPicker(mode: "workspace" | "project" | "batch" | "canvas" = "workspace") {
        if (openingPicker || pickerRef.value?.busy || workspaceUpdating.value || creating.value) return;
        openingPicker = true;
        pickerMode.value = mode;
        try {
            await nextTick();
            await pickerRef.value?.open();
        } finally {
            openingPicker = false;
        }
    }

    function openExistingProject() {
        createVisible.value = false;
        openPicker("project");
    }

    async function onPickerSelect(path: string) {
        if (pickerMode.value === 'canvas') {
            if (await selectSaveDirectory(path)) await startCanvasCreation();
            return;
        }
        if (pickerMode.value === "batch") {
            try {
                const preview = await importProjectsFromDirectory(path);
                if (!preview.candidates?.length) {
                    ElMessage.info("没有发现新的项目");
                    return;
                }
                const names = preview.candidates.slice(0, 5).map((item) => `• ${item.name}\n  ${item.directory}`).join("\n");
                const extra = preview.candidates.length > 5 ? `\n等 ${preview.candidates.length} 个项目` : "";
                const confirmed = await ElMessageBox.confirm(`将在此目录下导入以下项目：\n${names}${extra}\n\n只加入项目列表，不移动或删除文件。`, "确认批量导入", {
                    confirmButtonText: "导入项目",
                    cancelButtonText: "取消",
                    type: "info"
                }).then(() => true, () => false);
                if (!confirmed) return;
                const result = await importProjectsFromDirectory(path, true, preview.candidates);
                ElMessage.success(result.importedProjects ? `已导入 ${result.importedProjects} 个项目${result.skippedProjects ? `，${result.skippedProjects} 个项目已变化并跳过` : ""}` : "没有发现新的项目");
                await load();
            } catch (error) {
                ElMessage.error(error instanceof Error ? error.message : "批量导入失败");
            }
            return;
        }
        if (pickerMode.value === "project") {
            try {
                let project: ProjectDetail;
                try {
                    project = await openProjectDirectory(path);
                } catch (error) {
                    const status = (error as Error & { status?: number }).status;
                    if (status !== 409) throw error;
                    const confirm = await ElMessageBox.confirm(`“${path}”不是 H3 项目。确认后会在此文件夹中写入项目配置和画布文件。`, "初始化此文件夹？", {
                        confirmButtonText: "初始化并打开",
                        cancelButtonText: "取消",
                        type: "warning"
                    }).then(() => true, () => false);
                    if (!confirm) return;
                    project = await openProjectDirectory(path, true);
                }
                ElMessage.success(`已打开项目「${project.name}」`);
                emit("open", project);
            } catch (error) {
                ElMessage.error(error instanceof Error ? error.message : "打开项目失败");
            }
            return;
        }
        await selectSaveDirectory(path);
    }

    async function selectSaveDirectory(directory: string) {
        if (workspaceUpdating.value || creating.value) return;
        workspaceUpdating.value = true;
        workspaceVersion++;
        try {
            workspace.value = await setWorkspace(directory);
            return true;
        } catch (error) {
            ElMessage.error(error instanceof Error ? error.message : "更新工作目录失败");
            return false;
        } finally {
            workspaceVersion++;
            workspaceUpdating.value = false;
        }
    }

    function openCreateDialog() {
        createNameHint.value = "";
        createVisible.value = true;
    }

    async function startCanvasCreation() {
        if (creating.value || workspaceUpdating.value || !workspace.value || !entryReady.value) return;
        if (!canvasCreation.value && !saveDirectory.value) {
            await openPicker('canvas');
            return;
        }
        creating.value = true;
        canvasError.value = '';
        try {
            if (!canvasCreation.value) {
                const now = new Date();
                const part = (n: number) => String(n).padStart(2, '0');
                const stamp = `${now.getFullYear()}-${part(now.getMonth() + 1)}-${part(now.getDate())} ${part(now.getHours())}${part(now.getMinutes())}${part(now.getSeconds())}`;
                canvasCreation.value = {
                    requestId: crypto.randomUUID(),
                    name: `未命名画布 ${stamp}`,
                    directory: saveDirectory.value
                };
            }
            await persistEntry();
            const detail = await createCanvasProject(canvasCreation.value);
            const opened = await new Promise<boolean>(resolve => emit('open-created-canvas', detail, detail.firstCanvas.id, resolve));
            if (!opened) {
                canvasError.value = '画布已创建，但暂时无法打开。点击“重试打开画布”继续，不会重复创建项目。';
                return;
            }
            canvasCreation.value = null;
            await persistEntry();
        } catch (error) {
            const status = (error as { status?: number }).status;
            if (status && status >= 400 && status < 500) {
                canvasCreation.value = null;
                await persistEntry().catch(() => undefined);
            }
            canvasError.value = error instanceof Error ? error.message : '创建画布失败，请重试';
            if (canvasCreation.value) canvasError.value += '；可重试打开同一画布，不会重复创建项目。';
        } finally {
            creating.value = false;
        }
    }

    async function startAgentCreation() {
        if (!prompt.value.trim() && !attachments.value.length && !agentCreation.value) return void ElMessage.warning('请描述需求或添加附件');
        creating.value = true;
        errorMessage.value = '';
        try {
            await attachmentsRef.value?.flush();
            if (!agentCreation.value) agentCreation.value = {
                requestId: crypto.randomUUID(),
                name: prompt.value.trim().slice(0, 30) || '附件创作',
                prompt: prompt.value.trim(),
                directory: saveDirectory.value,
                attachmentIds: attachments.value.map(file => file.id),
                settings: {...agentSettings.value, useImages: useAttachmentImages.value}
            };
            await persistStudio();
            const detail = await agentRequest<ProjectDetail & {
                firstCanvas: ProjectCanvas
            }>('/api/agent-projects', agentCreation.value);
            const opened = await new Promise<boolean>(resolve => emit('open-created-canvas', detail, detail.firstCanvas.id, resolve));
            if (!opened) {
                errorMessage.value = '工程已创建，可重试打开同一画布';
                return;
            }
            agentCreation.value = null;
            prompt.value = '';
            attachments.value = [];
            originalPrompt.value = '';
            discardOptimization();
            await persistStudio();
        } catch (error) {
            const status = (error as any).status;
            if (status && status >= 400 && status < 500) agentCreation.value = null;
            errorMessage.value = (error as Error).message;
            await persistStudio();
        } finally {
            creating.value = false;
        }
    }

    async function startCreating() {
        if (creationEntry.value !== 'conversation') return;
        if (creating.value || workspaceUpdating.value || !workspace.value) return;
        if (!saveDirectory.value) {
            await openPicker("workspace");
            return;
        }
        const description = prompt.value.trim();
        if (attachmentsBusy.value) return void ElMessage.warning('请等待附件添加完成，失败的附件可重试或移除');
        if (generationType.value === 'agent') {
            await startAgentCreation();
            return;
        }
        if (attachmentModelError.value) return void ElMessage.warning(attachmentModelError.value);
        if (attachments.value.length && !description) return void ElMessage.warning('请补充一句创作要求，例如：根据附件制作一个广告视频');
        if (generationType.value === 'image') {
            if (!imageCreation.value) {
                if (!description) return void ElMessage.warning('请先描述想生成的图片');
                if (!imageModelId.value) return void emit('open-settings', 'image');
                const error = imageParamsError(imageCapability(imageModels.value.find(m => m.id === imageModelId.value)), imageParams.value);
                if (error) return void ElMessage.warning(error);
                imageCreation.value = {
                    attachmentIds: attachments.value.map(file => file.id),
                    useAttachmentImages: useAttachmentImages.value,
                    requestId: crypto.randomUUID(),
                    prompt: description,
                    modelId: imageModelId.value,
                    directory: saveDirectory.value,
                    params: {...imageParams.value}
                };
            }
            creating.value = true;
            errorMessage.value = '';
            try {
                await persistStudio();
                const detail = await createImageProject(imageCreation.value);
                const opened = await new Promise<boolean>(resolve => emit('open-created-canvas', detail, detail.firstCanvas.id, resolve));
                if (!opened) {
                    errorMessage.value = '项目已创建，但暂时无法打开。请重试打开同一创作。';
                    return;
                }
                imageCreation.value = null;
                prompt.value = '';
                attachments.value = [];
                suggestion.value = null;
                originalPrompt.value = '';
                optimizationId++;
                optimizing.value = false;
                try {
                    await persistStudio();
                } catch {
                    ElMessage.warning('项目已创建，但草稿清理失败；退出时会再次保存');
                }
            } catch (error) {
                const status = (error as { status?: number }).status;
                if (status && status >= 400 && status < 500) imageCreation.value = null;
                errorMessage.value = error instanceof Error ? error.message : '创建图片任务失败，可重试恢复';
            } finally {
                creating.value = false;
            }
            return;
        }
        if (!description) {
            createNameHint.value = "";
            createVisible.value = true;
            return;
        }
        creating.value = true;
        try {
            if (!textChoice.value) {
                ElMessage.warning("请先选择文本模型或本地规则");
                return;
            }
            emit("create", {
                attachments: [...attachments.value],
                useAttachmentImages: useAttachmentImages.value,
                name: description.slice(0, 40),
                prompt: description,
                textMode: textChoice.value === "rules" ? "rules" : "model",
                textModelId: textChoice.value === "rules" ? "" : textChoice.value,
                saveDirectory: saveDirectory.value,
                videoResolution: videoResolution.value
            });
        } finally {
            creating.value = false;
        }
    }

    function onProjectCreated(project: ProjectDetail & { firstCanvas: ProjectCanvas }) {
        emit("open", project);
    }

    async function completeVideoCreation(description: string, ids: string[]) {
        if (prompt.value.trim() !== description.trim() || JSON.stringify(attachments.value.map(file => file.id)) !== JSON.stringify(ids)) return;
        prompt.value = '';
        attachments.value = [];
        originalPrompt.value = '';
        discardOptimization();
        await persistStudio();
    }

    async function flushAttachments() {
        await attachmentsRef.value?.flush();
        if (studioReady) await persistStudio();
    }

    async function rename(project: Project) {
        const result = await ElMessageBox.prompt("请输入项目名称", "重命名项目", {
            inputValue: project.name,
            confirmButtonText: "保存",
            cancelButtonText: "取消",
            inputValidator: (value) => !!value?.trim() || "项目名称不能为空",
        }).catch(() => null);
        if (!result) return;
        try {
            const updated = await renameProject(project.id, result.value.trim());
            projects.value = projects.value.map((item) => (item.id === updated.id ? {
                ...item,
                name: updated.name
            } : item));
            ElMessage.success("项目已重命名");
        } catch (error) {
            ElMessage.error(error instanceof Error ? error.message : "重命名失败");
        }
    }

    async function remove(project: Project) {
        try {
            await ElMessageBox.confirm(
                `将只从项目列表移除「${project.name}」。文件夹和其中的文件都会保留：\n${project.directory}`,
                "从列表移除项目",
                {confirmButtonText: "移除", cancelButtonText: "取消", type: "warning"},
            );
        } catch {
            return;
        }
        try {
            await deleteProject(project.id);
            projects.value = projects.value.filter((item) => item.id !== project.id);
            ElMessage.success("项目已从列表移除，文件仍保留在磁盘");
        } catch (error) {
            ElMessage.error(error instanceof Error ? error.message : "删除项目失败");
        }
    }

    onMounted(() => {
        document.addEventListener("pointerdown", closeMoreMenuOnOutside);
        void load();
        refreshTimer.value = setInterval(() => {
            if (props.active && section.value !== "assets") void load(true);
        }, 4_000);
    });
    watch(() => props.active, active => {
        if (active) void load(true);
        else window.dispatchEvent(new CustomEvent("h3-project-preview", {detail: null}));
    });
    onBeforeUnmount(() => {
        if (refreshTimer.value) clearInterval(refreshTimer.value);
        document.removeEventListener("pointerdown", closeMoreMenuOnOutside);
    });

    return {
        emit,
        ref,
        IconCheck,
        IconChevronDown,
        IconDots,
        IconFolder,
        IconLayoutSidebarLeftCollapse,
        IconLayoutSidebarLeftExpand,
        IconMovie,
        IconPaperclip,
        IconPhoto,
        IconSettings,
        IconX,
        workspacePicker,
        newProjectDialog,
        IconWand,
        agentSettingsControl,
        projectMediaCard,
        imageSettings,
        videoResolutionSettings,
        canvasCreationCard,
        creationAttachments,
        optimizationSettings,
        purposeLabels,
        subjectLabels,
        styleLabels,
        generationTaskButton,
        router,
        section,
        showSection,
        projects,
        navigationItems,
        narrowScreen,
        narrowExpanded,
        sidebarReady,
        sidebarAnimated,
        sidebarCollapsed,
        toggleSidebar,
        workspace,
        saveDirectory,
        workspaceUpdating,
        prompt,
        attachments,
        attachmentsRef,
        attachmentsBusy,
        useAttachmentImages,
        studioReadyState,
        draggingAttachments,
        dragAttachments,
        leaveAttachments,
        dropAttachments,
        attachmentModelError,
        textChoice,
        generationType,
        creationEntry,
        entryReady,
        canvasCreation,
        canvasError,
        selectCreationEntry,
        onEntryKeydown,
        creationCopy,
        agentSettings,
        agentCreation,
        modeLabel,
        creationModeOpen,
        selectGenerationType,
        imageModels,
        imageModelId,
        paramsByModel,
        imageParams,
        videoResolution,
        originalPrompt,
        suggestion,
        imageCreation,
        optimizing,
        optimizationOptions,
        optimizationSettingsOpen,
        optimizationError,
        suggestionStale,
        optimizeDescription,
        adoptSuggestion,
        discardOptimization,
        adjustOptimizationProfile,
        restoreOriginalPrompt,
        promptEl,
        modelPopoverRef,
        scriptChoices,
        scriptModelLabel,
        scriptModelTitle,
        scriptModelIsRemote,
        pickScriptModel,
        focusComposer,
        loading,
        creating,
        errorMessage,
        pickerVisible,
        createVisible,
        createNameHint,
        pickerRef,
        moreMenuRef,
        moreOpen,
        pickerTitle,
        sectionLabel,
        openMedia,
        openProductionCanvas,
        openSettings,
        openPicker,
        openExistingProject,
        onPickerSelect,
        selectSaveDirectory,
        openCreateDialog,
        startCanvasCreation,
        startCreating,
        onProjectCreated,
        completeVideoCreation,
        flushAttachments,
        rename,
        remove
    };
}
