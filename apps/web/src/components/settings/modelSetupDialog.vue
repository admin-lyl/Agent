<template>
  <el-dialog v-model="visible" class="modelSetupDialog" width="min(760px, calc(100vw - 32px))" top="6vh" append-to-body
             :show-close="false" :close-on-click-modal="false" :close-on-press-escape="false" destroy-on-close
             @open="load" @closed="closed">
    <div v-loading="loading" class="setupContent">
      <header class="setupHeader">
        <span class="setupEyebrow">{{
            mode === 'welcome' ? '开始创作' : mode === 'done' ? '配置已保存' : '连接你的模型'
          }}</span>
        <h2>{{
            mode === 'welcome' ? '选择适合你的创作方式' : mode === 'api' ? '配置供应商 API' : mode === 'local' ? '连接已有本地模型' : mode === 'managed' ? '本地模型管理' : '可以开始使用了'
          }}</h2>
        <p>{{
            mode === 'welcome' ? '无需注册或登录。项目和配置保存在运行 XiaoF Video 的电脑上。' : mode === 'local' ? '先启动已有的模型服务，再按用途检测并接入。' : mode === 'managed' ? '查看电脑配置、管理已有服务，按需选择推荐安装方案。' : mode === 'done' ? '文本、图片和视频可以使用不同来源的模型。' : '使用你自己的账户密钥，费用由对应供应商收取。'
          }}</p>
      </header>
      <el-alert v-if="error" :title="error" type="error" show-icon :closable="false"/>
      <template v-if="mode === 'welcome'">
        <div class="setupChoices">
          <button type="button" @click="enter('api')">
            <IconCloud :size="28"/>
            <strong>配置 API</strong><span>没有本地模型也能使用。填写供应商地址、密钥和模型。</span><b>开始配置 →</b>
          </button>
          <button type="button" @click="enter('local')">
            <IconDeviceDesktop :size="28"/>
            <strong>连接本地模型</strong><span>接入 Ollama、LM Studio、ComfyUI / H3 或 Qwen 分镜服务。</span><b>检测本地服务
            →</b></button>
          <button type="button" @click="enterManaged">
            <IconCpu :size="28"/>
            <strong>本地模型管理</strong><span>查看电脑配置和已连接服务，推荐安装方案按需展开。</span><b>查看本地服务
            →</b></button>
        </div>
        <p class="setupHint">也可以先创建项目、编辑画布和保存素材，需要 AI 生成时再配置。</p>
        <footer class="setupFooter">
          <el-button :loading="saving" :disabled="loading" @click="finish">稍后配置，进入项目</el-button>
        </footer>
      </template>
      <template v-else-if="mode === 'managed'">
        <localModelsPanel @connect-existing="enter('local')" @configure-api="enter('api')"/>
        <footer class="setupFooter">
          <el-button @click="back">返回</el-button>
          <el-button type="primary" :loading="saving" @click="finish">{{
              returnToSettings ? '返回设置' : '进入项目'
            }}
          </el-button>
        </footer>
      </template>
      <template v-else-if="mode === 'api' || mode === 'local'">
        <div v-if="mode === 'local'" class="localDetection">
          <div class="detectionHeading"><span>{{ taskLabel }}模型 · 常用本地服务</span>
            <el-button text :loading="discovering" :disabled="busy" @click="discover">重新检测</el-button>
          </div>
          <div class="localServices">
            <button v-for="item in localPresets" :key="item.id" type="button"
                    :class="{ selected: presetId === item.id }" :disabled="busy" @click="selectLocal(item)">
              <strong>{{ item.name }}</strong><span :class="{ found: serviceCheck(item.id)?.endpoint === 'passed' }">{{
                discovering ? '正在检测…' : serviceCheck(item.id)?.endpoint === 'passed' ? '服务已响应' : '尚未连接'
              }}</span>
            </button>
          </div>
          <p v-if="serviceCheck(presetId)" class="setupHint">{{ serviceCheck(presetId)?.message }}</p>
        </div>
        <div class="setupFields">
          <label>用途
            <el-select v-model="taskType" aria-label="模型用途" :disabled="busy || lockTaskType" @change="changeTask">
              <el-option v-for="item in tasks" :key="item.value" :label="item.label" :value="item.value"/>
            </el-select>
          </label>
          <label v-if="mode === 'api'">供应商 / 接口
            <el-select v-model="presetId" aria-label="供应商" :disabled="busy" @change="applyPreset">
              <el-option v-for="item in apiPresets" :key="item.id" :label="item.name" :value="item.id"/>
            </el-select>
          </label>
          <label class="full">服务地址
            <el-input v-model="baseUrl" aria-label="服务地址" :disabled="busy"
                      :placeholder="presetId === 'h3-public' ? 'http://服务器:端口/h3' : mode === 'local' ? 'http://127.0.0.1:8188' : 'https://服务地址/v1'"/>
          </label>
          <template v-if="mode === 'api'">
            <label class="full">API Key
              <el-input v-model="credential" aria-label="API Key" :disabled="busy || noAuth" type="password"
                        show-password autocomplete="new-password" placeholder="输入你自己的 API Key"/>
            </label>
            <el-checkbox v-if="presetId === 'openai-compatible'" v-model="noAuth" class="full" :disabled="busy">此服务无需
              API Key（例如本机 Ollama）
            </el-checkbox>
          </template>
          <label v-if="mode === 'local'" class="full">访问密钥（可选）
            <el-input v-model="credential" type="password" show-password autocomplete="new-password" :disabled="busy"
                      placeholder="服务启用访问保护时填写" aria-label="本地访问密钥"/>
          </label>
          <label class="full">{{
              presetId === 'h3-public' ? '视频服务' : presetId === 'comfyui-image' ? 'Checkpoint 模型' : '模型 ID'
            }}
            <div class="setupModelRow">
              <el-select v-model="modelKey" filterable allow-create default-first-option
                         :disabled="busy || !!capability?.modelKey"
                         :placeholder="capability?.modelHint || '输入模型 ID，或从服务读取'" aria-label="模型 ID">
                <el-option v-for="item in catalogItems" :key="item.modelKey" :label="item.displayName"
                           :value="item.modelKey"/>
                <el-option v-if="capability?.modelKey" :label="capability.modelHint" :value="capability.modelKey"/>
              </el-select>
              <el-button v-if="!capability?.modelKey" :disabled="busy" :loading="catalogLoading" @click="catalog">
                读取模型
              </el-button>
            </div>
          </label>
        </div>
        <p v-if="presetId === 'h3-public'" class="setupHint">地址保留服务前缀（例如 /h3），不加 /v1 或 /api/generate。API
          Key 只填密钥，不加 Bearer。模型由服务端选择，无需填写模型 ID。当前支持文字生成 3～15 秒视频，暂不支持首尾帧；默认 24
          fps、0.4 百万像素、无音轨。密钥仅加密保存在本机。</p>
        <p v-else-if="presetId === 'custom-image-json'" class="setupHint">此入口按同步 JSON 图片服务接入：默认 POST
          /api/generate，将提示词、尺寸、步数、引导强度和种子映射到图片 API，并从 image_base64 保存 PNG。模型名称仅用于页面标识，默认不会发送
          model 字段；默认等待 3600 秒。需要其他字段格式时，可在“设置 → 图片模型 → 编辑模型”的参数中调整。</p>
        <p v-else class="setupHint">{{
            mode === 'api' ? '可手动填写模型 ID。目录可能包含多种模型，请选择支持当前用途的模型。密钥仅加密保存在运行 XiaoF Video 的电脑上。' : '支持修改地址和端口。127.0.0.1 指运行 XiaoF Video 的电脑；使用远程网页时，请填写该电脑能访问的模型服务地址。模型文件需要通过对应的运行环境启动后才能连接。'
          }}</p>
        <el-button v-if="mode === 'local' && taskType === 'video'" text :disabled="busy" @click="enterManaged">
          查看电脑配置和推荐安装方案
        </el-button>
        <el-checkbox v-model="setDefault" :disabled="busy">设为默认{{
            taskLabel
          }}模型{{ defaults[taskType] ? '（替换当前默认选择）' : '' }}
        </el-checkbox>
        <el-alert v-if="check" :title="check.message || '检测完成'"
                  :type="check.endpoint === 'failed' || check.ready === false ? 'warning' : 'success'" show-icon
                  :closable="false"/>
        <footer class="setupFooter">
          <el-button :disabled="busy" @click="back">{{ returnToSettings ? '取消并返回设置' : '返回' }}</el-button>
          <span class="footerSpacer"/>
          <el-button :loading="testing" :disabled="busy && !testing" @click="probe">检测连接</el-button>
          <el-button type="primary" :loading="saving" :disabled="busy && !saving" @click="save">保存模型</el-button>
        </footer>
      </template>
      <template v-else>
        <div class="setupSuccess">
          <IconCircleCheck :size="36"/>
          <strong>{{ savedName }}</strong><span>{{ savedNotice }}</span></div>
        <div class="setupSummary"><span v-for="item in tasks" :key="item.value">{{ item.label }}<b
            :class="{ configured: defaults[item.value] }">{{
            defaults[item.value] ? '已选择默认模型' : '可稍后配置'
          }}</b></span></div>
        <p class="setupHint">保存和连接检测不会发起生成。你可以在项目中主动提交一次生成，验证所选模型的实际效果。</p>
        <footer class="setupFooter">
          <el-button v-if="!returnToSettings" :disabled="saving" @click="back">继续配置其他模型</el-button>
          <el-button type="primary" :loading="saving" @click="finish">{{
              returnToSettings ? '返回设置' : '开始创作'
            }}
          </el-button>
        </footer>
      </template>
    </div>
  </el-dialog>
</template>

<script setup lang="ts">
import {computed, ref, watch} from "vue";
import {IconCloud, IconDeviceDesktop, IconCircleCheck, IconCpu} from "@tabler/icons-vue";
import localModelsPanel from "./localModelsPanel.vue";
import {
  completeModelSetup,
  discoverLocalServices,
  getModelDefaults,
  getModelSetup,
  probeProvider,
  readProviderCatalog,
  saveSetupConnection,
  type ConnectionPreset,
  type LocalServiceCheck,
  type ModelConnectionCheck,
  type ModelDefaults,
  type ModelTaskType
} from "../../api/workspace";

type Mode = "welcome" | "api" | "local" | "managed" | "done";
const props = withDefaults(defineProps<{
  initialMode?: "welcome" | "api" | "local";
  initialTaskType?: ModelTaskType;
  returnToSettings?: boolean;
  lockTaskType?: boolean
}>(), {initialMode: "welcome", initialTaskType: "text", returnToSettings: false, lockTaskType: false});
const emit = defineEmits<{ closed: [] }>();
const visible = defineModel<boolean>({required: true});
const mode = ref<Mode>("welcome");
const managedReturnMode = ref<"welcome" | "local">("welcome");
const tasks: Array<{ value: ModelTaskType; label: string }> = [{value: "text", label: "文本"}, {
  value: "image",
  label: "图片"
}, {value: "video", label: "视频"}];
const taskType = ref<ModelTaskType>("text");
const taskLabel = computed(() => tasks.find(item => item.value === taskType.value)!.label);
const presets = ref<ConnectionPreset[]>([]);
const presetId = ref("");
const preset = computed(() => presets.value.find(item => item.id === presetId.value));
const capability = computed(() => preset.value?.capabilities.find(item => item.taskType === taskType.value));
const apiPresets = computed(() => presets.value.filter(item => item.location !== "local" && item.capabilities.some(cap => cap.taskType === taskType.value)));
const localPresets = computed(() => presets.value.filter(item => item.location === "local" && item.capabilities.some(cap => cap.taskType === taskType.value)));
const defaults = ref<ModelDefaults>({text: "", image: "", video: "", textMode: "rules"});
const baseUrl = ref("");
const credential = ref("");
const noAuth = ref(false);
const modelKey = ref("");
const setDefault = ref(true);
const requestId = ref("");
const loading = ref(false), saving = ref(false), testing = ref(false), catalogLoading = ref(false),
    discovering = ref(false);
const busy = computed(() => loading.value || saving.value || testing.value || catalogLoading.value || discovering.value);
const error = ref("");
const check = ref<ModelConnectionCheck>();
const catalogItems = ref<Array<{ modelKey: string; displayName: string }>>([]);
const localChecks = ref<LocalServiceCheck[]>([]);
const savedName = ref("");
const savedNotice = ref("");
const serviceCheck = (id: string) => localChecks.value.find(item => item.presetId === id);
const fail = (reason: unknown) => {
  error.value = reason instanceof Error ? reason.message : "操作失败，请重试";
};

watch([baseUrl, credential, noAuth, modelKey, presetId], () => {
  check.value = undefined;
  error.value = "";
});
watch([baseUrl, credential, noAuth, presetId], () => {
  catalogItems.value = [];
});

async function load() {
  loading.value = true;
  error.value = "";
  credential.value = "";
  check.value = undefined;
  catalogItems.value = [];
  presetId.value = "";
  modelKey.value = "";
  localChecks.value = [];
  mode.value = props.initialMode;
  taskType.value = props.initialTaskType;
  try {
    const [setup, selection] = await Promise.all([getModelSetup(), getModelDefaults()]);
    presets.value = setup.presets;
    defaults.value = selection;
    if (mode.value !== "welcome") enter(mode.value as "api" | "local");
  } catch (reason) {
    fail(reason);
  } finally {
    loading.value = false;
  }
}

function applyPreset() {
  baseUrl.value = serviceCheck(presetId.value)?.baseUrl || preset.value?.baseUrl || "";
  credential.value = "";
  noAuth.value = false;
  modelKey.value = capability.value?.modelKey || "";
  setDefault.value = !defaults.value[taskType.value];
  requestId.value = crypto.randomUUID();
  check.value = undefined;
  error.value = "";
}

function changeTask() {
  const available = mode.value === "local" ? localPresets.value : apiPresets.value;
  if (!available.some(item => item.id === presetId.value)) presetId.value = available[0]?.id || "";
  applyPreset();
  if (mode.value === "local") void discover();
}

function selectLocal(item: ConnectionPreset) {
  presetId.value = item.id;
  applyPreset();
}

function enter(next: "api" | "local") {
  mode.value = next;
  changeTask();
}

function enterManaged() {
  managedReturnMode.value = mode.value === "local" ? "local" : "welcome";
  mode.value = "managed";
}

function back() {
  credential.value = "";
  check.value = undefined;
  error.value = "";
  if (mode.value === "managed") mode.value = managedReturnMode.value;
  else if (props.returnToSettings) visible.value = false;
  else mode.value = "welcome";
}

function closed() {
  credential.value = "";
  emit("closed");
}

function connectionInput() {
  if (!preset.value || !capability.value) throw new Error("请选择供应商和模型用途");
  if (!baseUrl.value.trim()) throw new Error("请填写服务地址");
  if (mode.value === "api" && !noAuth.value && !credential.value.trim()) throw new Error("请填写 API Key");
  return {
    draft: {
      ...preset.value,
      baseUrl: baseUrl.value.trim(),
      authType: noAuth.value ? "none" : mode.value === "local" && credential.value.trim() ? "bearer" : preset.value.authType,
      credentialAction: credential.value.trim() ? "replace" : "clear",
      credential: credential.value
    }, adapterType: capability.value.adapterType, modelKey: modelKey.value.trim()
  };
}

async function discover() {
  const currentTask = taskType.value, currentPreset = presetId.value, currentUrl = baseUrl.value;
  discovering.value = true;
  try {
    const results = await discoverLocalServices(currentTask);
    if (!visible.value || mode.value !== "local" || taskType.value !== currentTask) return;
    localChecks.value = results;
    if (presetId.value === currentPreset && baseUrl.value === currentUrl) {
      baseUrl.value = serviceCheck(currentPreset)?.baseUrl || currentUrl;
    }
  } catch (reason) {
    fail(reason);
  } finally {
    discovering.value = false;
  }
}

async function probe() {
  testing.value = true;
  error.value = "";
  check.value = undefined;
  try {
    check.value = await probeProvider(connectionInput());
  } catch (reason) {
    fail(reason);
  } finally {
    testing.value = false;
  }
}

async function catalog() {
  catalogLoading.value = true;
  error.value = "";
  try {
    catalogItems.value = await readProviderCatalog(connectionInput());
    if (!catalogItems.value.length) error.value = "服务未提供模型目录，请手动填写模型 ID。";
  } catch (reason) {
    fail(reason);
  } finally {
    catalogLoading.value = false;
  }
}

async function save() {
  saving.value = true;
  error.value = "";
  try {
    const input = connectionInput();
    if (!input.modelKey) throw new Error("请输入或选择模型 ID");
    const result = await saveSetupConnection({
      requestId: requestId.value,
      presetId: presetId.value,
      taskType: taskType.value,
      baseUrl: input.draft.baseUrl,
      authType: input.draft.authType,
      credential: credential.value,
      modelKey: input.modelKey,
      setDefault: setDefault.value
    });
    defaults.value = result.defaults;
    savedName.value = result.model.displayName;
    const enabled = result.provider.enabled && result.model.enabled && result.model.routes.some(route => route.taskType === taskType.value && route.enabled);
    savedNotice.value = !enabled ? "已保留已有配置及停用状态，需要使用时请在模型设置中启用。"
        : result.reusedModel ? "已复用现有连接和模型，可在项目中选择使用。"
            : result.reusedProvider ? "模型已添加到已有连接，可在项目中选择使用。" : `${taskLabel.value}模型已保存，可在项目中选择使用。`;
    credential.value = "";
    mode.value = "done";
    window.dispatchEvent(new Event("model-settings-changed"));
  } catch (reason) {
    fail(reason);
  } finally {
    saving.value = false;
  }
}

async function finish() {
  saving.value = true;
  try {
    await completeModelSetup();
    visible.value = false;
  } catch (reason) {
    fail(reason);
  } finally {
    saving.value = false;
  }
}
</script>

<style>
.modelSetupDialog.el-dialog {
  --el-dialog-bg-color: var(--h3-surface);
  --el-dialog-padding-primary: 0;
  overflow: hidden;
  border: 1px solid var(--h3-border);
  border-radius: 16px;
  color: var(--h3-text);
  background: var(--h3-surface);
}

.modelSetupDialog .el-dialog__header {
  display: none;
}

.modelSetupDialog .el-dialog__body {
  padding: 0;
}
</style>
<style scoped>
.setupContent {
  display: flex;
  flex-direction: column;
  gap: 18px;
  max-height: 86vh;
  padding: 32px;
  overflow-y: auto;
}

.setupEyebrow {
  color: var(--h3-accent);
  font-size: 11px;
  letter-spacing: 2px;
}

.setupHeader h2 {
  margin: 12px 0 10px;
  font-size: 26px;
  font-weight: 600;
}

.setupHeader p, .setupHint {
  margin: 0;
  color: var(--h3-text-secondary);
  font-size: 12px;
  line-height: 1.8;
}

.setupChoices {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 12px;
  margin: 8px 0;
}

.setupChoices button {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 20px 16px;
  border: 1px solid var(--h3-border);
  border-radius: 12px;
  background: var(--h3-surface-raised);
  color: var(--h3-text);
  text-align: left;
  cursor: pointer;
}

.setupChoices button:hover {
  border-color: var(--h3-accent);
  background: var(--h3-surface-hover);
}

.setupChoices svg {
  color: var(--h3-accent);
}

.setupChoices strong {
  font-size: 17px;
}

.setupChoices span {
  color: var(--h3-text-secondary);
  font-size: 12px;
  line-height: 1.8;
}

.setupChoices b {
  margin-top: auto;
  padding-top: 6px;
  color: var(--h3-accent);
  font-size: 12px;
  font-weight: 500;
}

.setupFooter {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  margin-top: 4px;
  padding-top: 18px;
  border-top: 1px solid var(--h3-border);
}

.setupFooter .el-button + .el-button {
  margin-left: 0;
}

.footerSpacer {
  flex: 1;
}

.setupFields {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
}

.setupFields label {
  display: flex;
  flex-direction: column;
  gap: 8px;
  color: var(--h3-text);
  font-size: 12px;
}

.setupFields .full {
  grid-column: 1 / -1;
}

.setupModelRow {
  display: flex;
  gap: 10px;
}

.setupModelRow .el-select {
  min-width: 0;
  flex: 1;
}

.detectionHeading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
}

.localServices {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
  margin-bottom: 10px;
}

.localServices button {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 10px;
  border: 1px solid var(--h3-border);
  border-radius: 8px;
  background: var(--h3-surface-raised);
  color: var(--h3-text);
  text-align: left;
  cursor: pointer;
}

.localServices button.selected {
  border-color: var(--h3-accent);
}

.localServices strong {
  font-size: 12px;
}

.localServices span {
  color: var(--h3-text-secondary);
  font-size: 11px;
}

.localServices .found {
  color: var(--h3-success);
}

.setupSuccess {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 22px;
  border: 1px solid var(--h3-success-border);
  border-radius: 12px;
  background: var(--h3-success-soft);
}

.setupSuccess svg {
  color: var(--h3-success);
}

.setupSuccess span {
  color: var(--h3-text-secondary);
  font-size: 12px;
}

.setupSuccess strong {
  max-width: 100%;
  overflow-wrap: anywhere;
}

.setupSummary {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 4px 8px;
}

.setupSummary > span {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
}

.setupSummary b {
  color: #8f9a91;
  font-weight: 400;
}

.setupSummary .configured {
  color: var(--h3-success);
}

@media (max-width: 580px) {
  .setupContent {
    padding: 24px 18px;
  }

  .setupChoices, .setupFields {
    grid-template-columns: 1fr;
  }

  .localServices {
    grid-template-columns: 1fr;
  }

  .setupFooter {
    flex-wrap: wrap;
  }

  .setupHeader h2 {
    font-size: 22px;
  }
}
</style>
