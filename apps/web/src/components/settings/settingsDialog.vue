<template>
  <el-dialog v-model="visible" class="settingsDialog" width="min(1040px, calc(100vw - 24px))" top="4vh" append-to-body
             :show-close="false" :close-on-click-modal="false" destroy-on-close @open="load">
    <div class="settingsLayout">
      <aside class="settingsSidebar">
        <div class="settingsNavTitle">
          <IconSettings :size="16"/>
          <strong>通用设置</strong></div>
        <nav class="settingsNav" aria-label="设置分类">
          <button v-for="item in categories" :key="item.key" type="button" :class="{active: category === item.key}"
                  @click="selectCategory(item.key)">
            <component :is="item.icon" :size="17"/>
            {{ item.label }}
          </button>
        </nav>
        <div class="settingsSidebarFoot">XiaoF Video<br/><span>本地与云端模型</span></div>
      </aside>
      <main class="settingsContent">
        <header class="settingsTopbar">
          <div>
            <button v-if="editing" class="backButton" @click="back">‹ 返回供应商列表</button>
            <h2>{{ title }}</h2>
            <p>{{
                category === 'local' ? '查看电脑配置、管理已有服务，按需选择推荐安装方案。' : editing ? '连接配置跨项目复用，模型按能力选择执行接口。' : '先配置供应商，再在创作台和画布中选择模型。'
              }}</p></div>
          <button class="closeButton" aria-label="关闭设置" @click="visible = false">
            <IconX :size="20"/>
          </button>
        </header>
        <section v-loading="loading" class="settingsSection">
          <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon/>
          <localModelsPanel v-if="category === 'local'"
                            @connect-existing="emit('quick-setup', 'local', 'text', category)"
                            @configure-api="emit('quick-setup', 'api', 'text', category)"
                            @models-changed="refresh(false).catch(fail)"/>
          <template v-else-if="!editing">
            <div class="quickSetupRow">
              <div><strong>快速接入模型</strong>
                <p class="fieldHint">填写 API 或连接已有本地服务，文字、图片和视频可以分别配置。</p></div>
              <el-button @click="emit('quick-setup', 'api', taskType, category)">配置 API</el-button>
              <el-button @click="emit('quick-setup', 'local', taskType, category)">连接本地模型</el-button>
            </div>
            <div class="defaultRow"><span>应用默认模型</span>
              <el-select v-model="defaults[taskType]" clearable placeholder="请选择默认模型" @change="setDefault">
                <el-option v-for="model in selectableModels" :key="model.id" :label="modelLabel(model)"
                           :value="model.id"/>
              </el-select>
            </div>
            <article v-for="provider in filteredProviders" :key="provider.id" class="providerCard">
              <div class="providerHeading">
                <div><h3>{{ provider.name }}</h3>
                  <p>{{ provider.baseUrl }}</p><small v-if="duplicateConnectionCount(provider)>1"
                                                      class="duplicateNotice">疑似重复连接 · 相同服务地址共
                    {{ duplicateConnectionCount(provider) }} 条；请核对密钥、请求头和用途后手动清理</small></div>
                <span class="connectionBadge">{{
                    locationLabel(provider.location)
                  }} · {{ provider.enabled ? '已启用' : '已停用' }}</span></div>
              <footer><span>{{
                  provider.models.filter(m => m.routes.some(r => r.taskType === taskType)).length
                }} 个模型</span>
                <div>
                  <button @click="edit(provider)">
                    <IconEdit :size="14"/>
                    编辑
                  </button>
                  <button @click="toggleProvider(provider)">{{ provider.enabled ? '停用' : '启用' }}</button>
                  <button class="dangerText" @click="removeProvider(provider)">
                    <IconTrash :size="14"/>
                    删除
                  </button>
                </div>
              </footer>
            </article>
            <p v-if="!filteredProviders.length" class="fieldHint">此分类尚未添加供应商。可新建连接，或复用已有连接。</p>
            <button class="addProviderButton" @click="addVisible = true">
              <IconPlus :size="15"/>
              添加供应商 / 复用连接
            </button>
          </template>
          <template v-else>
            <div class="editorCard">
              <div class="formGrid">
                <label>名称
                  <el-input v-model="form.name"/>
                </label><label>部署位置
                <el-select v-model="form.location">
                  <el-option label="本地" value="local"/>
                  <el-option label="自建服务" value="self-hosted"/>
                  <el-option label="云端" value="cloud"/>
                </el-select>
              </label>
                <label class="wide">API Base URL
                  <el-input v-model="form.baseUrl" placeholder="https://api.siliconflow.cn/v1"/>
                </label>
                <div v-if="draftDuplicates.length" class="wide connectionSuggestions" role="status">
                  <small class="duplicateNotice">相同服务地址已有 {{ draftDuplicates.length }}
                    条连接。核对密钥、请求头和用途后，可打开已有连接添加模型。</small>
                  <el-button v-for="provider in draftDuplicates" :key="provider.id" size="small"
                             @click="edit(provider)">打开连接：{{ provider.name }}
                  </el-button>
                </div>
                <el-alert v-if="form.providerType === 'custom-image-json' && isInsecureCustomImageUrl" class="wide"
                          title="此接口使用 HTTP，密钥和图片数据在网络传输时未加密。请仅在信任该网络时使用。"
                          type="warning" :closable="false" show-icon/>
                <label>认证方式
                  <el-select v-model="form.authType">
                    <el-option label="无需认证" value="none"/>
                    <el-option label="Bearer API Key" value="bearer"/>
                    <el-option label="Anthropic API Key" value="anthropic-api-key"/>
                  </el-select>
                </label>
                <label>API Key
                  <el-input v-model="credential" type="password" show-password
                            :placeholder="form.credentialConfigured ? '已保存；不输入则保留' : '输入你的 API Key'"
                            autocomplete="new-password"/>
                </label>
                <label>超时（秒）
                  <el-input-number v-model="timeoutSeconds" :min="1" :max="3600"/>
                </label><label>连接状态
                <el-switch v-model="form.enabled" active-text="启用"/>
              </label>
                <label class="wide">自定义请求头（JSON，可选）
                  <el-input v-model="headersText" type="textarea" :rows="2" placeholder='{"X-Custom-Header":"value"}'/>
                </label>
              </div>
              <el-checkbox v-if="form.credentialConfigured" v-model="clearCredential">清除已保存密钥</el-checkbox>
              <p class="fieldHint">本地地址相对于后端运行环境。密钥只保存在后端；测试连接不会自动生成图片或视频。</p>
              <div class="toolbar">
                <el-select v-model="probeAdapter">
                  <el-option v-for="adapter in adapters" :key="adapter.id" :label="adapter.label" :value="adapter.id"/>
                </el-select>
                <el-button :loading="testing" @click="probe">测试连接</el-button>
                <el-button type="primary" :loading="saving" @click="save">保存连接</el-button>
              </div>
              <el-alert v-if="check" :title="check.message || '测试完成'"
                        :type="check.endpoint === 'failed' ? 'warning' : 'info'" :closable="false" show-icon/>
            </div>
            <div class="modelCard">
              <div class="sectionTitle">
                <div><h3>模型列表</h3>
                  <p>{{ allModels ? '该供应商所有模型' : '当前分类模型' }}</p></div>
                <el-switch v-model="allModels" active-text="查看全部"/>
              </div>
              <p v-if="!form.id" class="fieldHint">先保存连接，再添加或读取模型。</p>
              <div v-for="model in editorModels" :key="model.id" class="modelRow">
                <div><strong>{{ model.displayName }}</strong><small>{{ model.modelKey }} ·
                  {{ model.routes.map(r => r.taskType).join(' / ') }}{{ model.enabled ? '' : ' · 已停用' }}</small>
                </div>
                <el-button size="small" @click="editModel(model)">编辑</el-button>
                <el-button size="small" @click="setModelDefault(model)">设为默认</el-button>
                <el-button size="small" type="danger" text @click="removeModel(model)">删除</el-button>
              </div>
              <div class="toolbar">
                <el-button :disabled="!form.id" @click="editModel()">添加模型</el-button>
                <el-button :disabled="!form.id" :loading="catalogLoading" @click="catalog">从服务读取模型</el-button>
              </div>
            </div>
          </template>
        </section>
        <footer class="settingsFooter">
          <el-button @click="editing ? back() : visible = false">{{ editing ? '返回列表' : '关闭' }}</el-button>
        </footer>
      </main>
    </div>
    <el-dialog v-model="addVisible" title="添加模型供应商" width="min(660px,90vw)" append-to-body>
      <div class="presetGrid">
        <el-button v-for="preset in availablePresets" :key="preset.id" @click="newProvider(preset.id)">{{
            preset.label
          }}
        </el-button>
      </div>
      <p>复用已有连接</p>
      <el-select placeholder="选择已保存供应商" @change="reuse">
        <el-option v-for="provider in providers" :key="provider.id" :label="provider.name" :value="provider.id"/>
      </el-select>
    </el-dialog>
    <el-dialog v-model="modelVisible" :title="modelForm.id ? '编辑模型' : '添加模型'" width="min(700px,90vw)"
               append-to-body :close-on-click-modal="false">
      <div class="formGrid"><label>显示名称
        <el-input v-model="modelForm.displayName"/>
      </label><label>模型 ID
        <el-input v-model="modelForm.modelKey"/>
      </label><label>启用
        <el-switch v-model="modelForm.enabled"/>
      </label></div>
      <div v-for="route in modelForm.routes" :key="route.taskType" class="routeRow">
        <label>接口
          <el-select v-model="route.adapterType" @change="changeRouteAdapter(route)">
            <el-option v-for="adapter in adapters.filter(a => a.taskType === route.taskType)" :key="adapter.id"
                       :label="adapter.label + (adapter.implemented ? '' : '（执行器尚未接入）')" :value="adapter.id"/>
          </el-select>
        </label>
        <label v-if="route.taskType === 'text' && ['openai-chat','anthropic-messages'].includes(route.adapterType)">图片理解能力
          <el-select :model-value="visionMode(route.paramsText)" aria-label="模型图片理解能力"
                     @change="setVisionMode(route, $event)">
            <el-option value="auto" label="自动识别"/>
            <el-option value="yes" label="支持图片理解"/>
            <el-option value="no" label="仅处理文字"/>
          </el-select>
          <small class="fieldHint">按模型服务商说明设置。自动识别未覆盖的新模型可手动声明。</small></label>
        <template v-if="route.adapterType === 'custom-image-json' && route.custom">
          <div class="customProtocolEditor">
            <strong>同步 JSON 图片接口</strong>
            <div class="formGrid">
              <label>生成路径
                <el-input v-model="route.custom.endpoint" placeholder="api/generate"/>
              </label>
              <label>检测路径
                <el-input v-model="route.custom.probePath" placeholder="health"/>
              </label>
              <label>提示词字段
                <el-input v-model="route.custom.promptField" placeholder="prompt"/>
              </label>
              <label>负面提示词字段
                <el-input v-model="route.custom.negativePromptField" placeholder="negative_prompt"/>
              </label>
              <label>宽度字段
                <el-input v-model="route.custom.widthField" placeholder="width"/>
              </label>
              <label>高度字段
                <el-input v-model="route.custom.heightField" placeholder="height"/>
              </label>
              <label>步数字段
                <el-input v-model="route.custom.stepsField" placeholder="steps"/>
              </label>
              <label>引导强度字段
                <el-input v-model="route.custom.guidanceScaleField" placeholder="guidance_scale"/>
              </label>
              <label>种子字段
                <el-input v-model="route.custom.seedField" placeholder="seed"/>
              </label>
              <label>默认步数
                <el-input-number v-model="route.custom.defaultSteps" :min="1" :max="100"/>
              </label>
              <label>默认引导强度
                <el-input-number v-model="route.custom.defaultGuidanceScale" :min="0" :max="20" :step="0.1"/>
              </label>
              <label>默认种子
                <el-input-number v-model="route.custom.defaultSeed" :min="-1" :max="2147483647"/>
              </label>
              <label class="wide">固定请求参数（JSON）
                <el-input v-model="route.custom.fixedParamsText" type="textarea" :rows="3"
                          placeholder="固定参数 JSON 对象"/>
              </label>
              <label>Base64 结果字段
                <el-input v-model="route.custom.responseBase64Path" placeholder="image_base64"/>
              </label>
              <label>图片 URL 字段
                <el-input v-model="route.custom.responseUrlPath" placeholder="url"/>
              </label>
              <label>图片 MIME 类型
                <el-input v-model="route.custom.responseMimeType" placeholder="image/png"/>
              </label>
            </div>
            <small class="fieldHint">字段可填写 JSON 路径，例如 data.image_base64。留空表示不发送或不读取。</small>
            <pre class="requestPreview">{{ customPreview(route) }}</pre>
          </div>
        </template>
        <label v-else>参数（JSON）
          <el-input v-model="route.paramsText" type="textarea" :rows="3"/>
        </label>
        <label>端点覆盖（可选）
          <el-input v-model="route.baseUrlOverride"/>
        </label>
      </div>
      <p class="fieldHint">文本可设置 maxTokens；硅基流动可设置 enableThinking 和 thinkingBudget，Qwen3 系列非 Thinking
        模型默认关闭思考。视频可设置 durations 和 firstFrame；本地图片设置 checkpoint 文件名。自定义同步 JSON 图片可设置
        endpoint、probePath、requestFields、fixedParams、responseBase64Path、responseUrlPath 和
        responseMimeType。实际能力以适配器和模型共同支持为准。</p>
      <template #footer>
        <el-button @click="modelVisible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="saveModel">保存模型</el-button>
      </template>
    </el-dialog>
    <el-dialog v-model="catalogVisible" title="选择要添加的模型" width="min(700px,90vw)" append-to-body>
      <el-input v-model="catalogQuery" placeholder="搜索模型 ID"/>
      <div class="catalogList"><label
          v-for="item in catalogItems.filter(i => i.modelKey.toLowerCase().includes(catalogQuery.toLowerCase()))"
          :key="item.modelKey">
        <el-checkbox v-model="item.selected" :disabled="form.models.some(m => m.modelKey === item.modelKey)"/>
        {{ item.modelKey }}</label></div>
      <template #footer>
        <el-button @click="catalogVisible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="importCatalog">添加所选模型</el-button>
      </template>
    </el-dialog>
  </el-dialog>
</template>
<script setup lang="ts">
import {computed, ref} from "vue";
import {ElMessage, ElMessageBox} from "element-plus";
import {
  IconSettings,
  IconX,
  IconPlus,
  IconEdit,
  IconTrash,
  IconMessage,
  IconMovie,
  IconPhoto,
  IconDeviceDesktop
} from "@tabler/icons-vue";
import localModelsPanel from "./localModelsPanel.vue";
import {suspectedProviderDuplicates} from '@h3-video/shared/modelProviderIdentity';
import {
  listModelAdapters,
  listModelProviders,
  createModelProvider,
  updateModelProvider,
  deleteModelProvider,
  addProviderModel,
  updateModel,
  deleteModel,
  getModelDefaults,
  saveModelDefaults,
  probeProvider,
  readProviderCatalog,
  type ModelProvider,
  type ModelRecord,
  type ModelAdapterInfo,
  type ModelTaskType,
  type ModelConnectionCheck,
  type ModelDefaults
} from "../../api/workspace";
import type {SettingsCategory as Category} from "../../lib/modelSetup";

const props = withDefaults(defineProps<{ initialCategory?: Category }>(), {initialCategory: "text"});
const visible = defineModel<boolean>({required: true});
const emit = defineEmits<{ "quick-setup": [mode: "api" | "local", taskType: ModelTaskType, category: Category] }>();
const categories = [{key: "text" as Category, label: "文本模型", icon: IconMessage}, {
  key: "image" as Category,
  label: "图片模型",
  icon: IconPhoto
}, {key: "media" as Category, label: "媒体模型", icon: IconMovie}, {
  key: "local" as Category,
  label: "本地模型管理",
  icon: IconDeviceDesktop
}];
const category = ref<Category>("text"), providers = ref<ModelProvider[]>([]), adapters = ref<ModelAdapterInfo[]>([]);
const taskType = computed<ModelTaskType>(() => category.value === "media" || category.value === "local" ? "video" : category.value);
const title = computed(() => categories.find(c => c.key === category.value)!.label);
const loading = ref(false), saving = ref(false), testing = ref(false), catalogLoading = ref(false),
    editing = ref(false), error = ref("");
const defaults = ref<ModelDefaults>({text: "", image: "", video: "", textMode: "model"});
const addVisible = ref(false), modelVisible = ref(false), catalogVisible = ref(false), allModels = ref(false);
const credential = ref(""), clearCredential = ref(false), headersText = ref("{}"), timeoutSeconds = ref(120),
    probeAdapter = ref("openai-chat"), check = ref<ModelConnectionCheck>();
const blank = (): ModelProvider => ({
  id: "",
  name: "",
  providerType: "custom",
  location: "cloud",
  baseUrl: "",
  authType: "bearer",
  headers: {},
  timeoutMs: 120000,
  enabled: true,
  credentialConfigured: false,
  credentialMasked: "",
  models: []
});
const form = ref<ModelProvider>(blank());
type CustomProtocolForm = {
  endpoint: string;
  probePath: string;
  promptField: string;
  negativePromptField: string;
  widthField: string;
  heightField: string;
  stepsField: string;
  guidanceScaleField: string;
  seedField: string;
  defaultSteps: number;
  defaultGuidanceScale: number;
  defaultSeed: number;
  fixedParamsText: string;
  responseBase64Path: string;
  responseUrlPath: string;
  responseMimeType: string
};
type RouteForm = {
  taskType: ModelTaskType;
  adapterType: string;
  enabled: boolean;
  paramsText: string;
  baseUrlOverride: string;
  custom?: CustomProtocolForm
};
const modelForm = ref({id: "", displayName: "", modelKey: "", enabled: true, routes: [] as RouteForm[]});
const catalogItems = ref<Array<{ modelKey: string; displayName: string; selected: boolean }>>([]),
    catalogQuery = ref("");
const filteredProviders = computed(() => providers.value.filter(p => !p.models.length || p.models.some(m => m.routes.some(r => r.taskType === taskType.value))));
const duplicateConnectionCount = (provider: ModelProvider) => 1 + suspectedProviderDuplicates(providers.value, provider).length;
const draftDuplicates = computed(() => suspectedProviderDuplicates(providers.value, form.value));
const selectableModels = computed(() => providers.value.filter(p => p.enabled).flatMap(p => p.models.filter(m => m.enabled && m.routes.some(r => r.taskType === taskType.value && r.enabled && adapters.value.some(a => a.id === r.adapterType && a.implemented))).map(m => ({
  ...m,
  providerName: p.name,
  location: p.location
}))));
const editorModels = computed(() => form.value.models.filter(m => allModels.value || m.routes.some(r => r.taskType === taskType.value)));
const isInsecureCustomImageUrl = computed(() => {
  try {
    return new URL(form.value.baseUrl).protocol === 'http:';
  } catch {
    return false;
  }
});
const presets = [{id: "siliconflow", label: "硅基流动", url: "https://api.siliconflow.cn/v1"}, {
  id: "deepseek",
  label: "DeepSeek",
  url: "https://api.deepseek.com/v1"
}, {id: "moonshot", label: "Kimi / Moonshot", url: "https://api.moonshot.cn/v1"}, {
  id: "anthropic",
  label: "Claude",
  url: "https://api.anthropic.com/v1"
}, {id: "openai", label: "OpenAI API", url: "https://api.openai.com/v1"}, {
  id: "xiaomi",
  label: "Xiaomi MiMo",
  url: "https://api.xiaomimimo.com/v1"
}, {id: "local", label: "本地服务", url: "http://127.0.0.1:8188"}, {
  id: "custom",
  label: "自定义 API",
  url: ""
}, {id: "custom-image-json", label: "自定义同步 JSON 图片", url: ""}];
const availablePresets = computed(() => presets.filter(p => taskType.value === "text" || ["siliconflow", "local", "custom", ...(taskType.value === "image" ? ["openai", "custom-image-json"] : [])].includes(p.id)));

function locationLabel(value?: string) {
  return value === "local" ? "本地" : value === "self-hosted" ? "自建" : "云端";
}

function modelLabel(model: ModelRecord) {
  return locationLabel(model.location) + " · " + (model.providerName || form.value.name) + " · " + model.displayName;
}

function fail(e: unknown) {
  error.value = e instanceof Error ? e.message : "操作失败";
  ElMessage.error(error.value);
}

async function load() {
  category.value = props.initialCategory;
  editing.value = false;
  error.value = "";
  loading.value = true;
  try {
    await refresh();
    adapters.value = await listModelAdapters();
  } catch (e) {
    fail(e);
  } finally {
    loading.value = false;
  }
}

async function refresh(notify = true) {
  [providers.value, defaults.value] = await Promise.all([listModelProviders(), getModelDefaults()]);
  if (form.value.id) form.value = providers.value.find(p => p.id === form.value.id) || form.value;
  if (notify) window.dispatchEvent(new Event("model-settings-changed"));
}

function selectCategory(value: Category) {
  category.value = value;
  editing.value = false;
  error.value = "";
}

function back() {
  editing.value = false;
  check.value = undefined;
  error.value = "";
}

function edit(provider: ModelProvider) {
  form.value = JSON.parse(JSON.stringify(provider));
  credential.value = "";
  clearCredential.value = false;
  headersText.value = JSON.stringify(provider.headers, null, 2);
  timeoutSeconds.value = provider.timeoutMs / 1000;
  probeAdapter.value = provider.models.flatMap(m => m.routes).find(r => r.taskType === taskType.value)?.adapterType || defaultAdapter();
  editing.value = true;
  check.value = undefined;
  error.value = "";
}

function defaultAdapter() {
  if (taskType.value === 'video' && form.value.providerType === 'h3-public') return 'h3-public-video';
  if (taskType.value === 'image' && form.value.providerType === 'custom-image-json') return 'custom-image-json';
  return taskType.value === "text" ? (form.value.providerType === "anthropic" ? "anthropic-messages" : "openai-chat") : form.value.location === "local" ? (taskType.value === "image" ? "comfyui-checkpoint-image" : "comfyui-h3-video") : (taskType.value === "image" ? (["openai", "custom"].includes(form.value.providerType) ? "openai-images" : "siliconflow-image") : "siliconflow-video");
}

function newProvider(id: string) {
  const preset = presets.find(p => p.id === id)!;
  form.value = {
    ...blank(),
    name: preset.label,
    providerType: id,
    baseUrl: preset.url,
    location: id === "local" ? "local" : "cloud",
    authType: id === "local" ? "none" : id === "anthropic" ? "anthropic-api-key" : "bearer"
  };
  credential.value = "";
  clearCredential.value = false;
  headersText.value = "{}";
  timeoutSeconds.value = id === "custom-image-json" ? 3600 : 120;
  probeAdapter.value = defaultAdapter();
  editing.value = true;
  addVisible.value = false;
  check.value = undefined;
}

function reuse(id: string) {
  const provider = providers.value.find(p => p.id === id);
  if (provider) {
    edit(provider);
    addVisible.value = false;
    editModel();
  }
}

function payload() {
  return {
    ...form.value,
    models: undefined,
    headers: JSON.parse(headersText.value),
    timeoutMs: timeoutSeconds.value * 1000,
    credentialAction: clearCredential.value ? "clear" : credential.value ? "replace" : "keep",
    credential: credential.value || undefined
  };
}

function probePayload() {
  const route = form.value.models.flatMap(model => model.routes).find(item => item.taskType === taskType.value && item.adapterType === probeAdapter.value);
  const model = form.value.models.find(item => route && item.routes.some(candidate => candidate === route));
  return {...(model ? {modelKey: model.modelKey} : {}), ...(route ? {params: route.params} : {})};
}

async function save() {
  saving.value = true;
  error.value = "";
  try {
    const body = payload();
    form.value = form.value.id ? await updateModelProvider(form.value.id, body) : await createModelProvider(body);
    credential.value = "";
    clearCredential.value = false;
    await refresh();
    ElMessage.success("连接已保存");
  } catch (e) {
    fail(e);
  } finally {
    saving.value = false;
  }
}

async function probe() {
  testing.value = true;
  check.value = undefined;
  try {
    check.value = await probeProvider({
      providerId: form.value.id || undefined,
      draft: payload(),
      adapterType: probeAdapter.value, ...probePayload()
    });
  } catch (e) {
    fail(e);
  } finally {
    testing.value = false;
  }
}

async function catalog() {
  catalogLoading.value = true;
  try {
    const items = await readProviderCatalog({
      providerId: form.value.id,
      draft: payload(),
      adapterType: probeAdapter.value
    });
    catalogItems.value = items.map(item => ({...item, selected: false}));
    if (!items.length) ElMessage.info("服务未提供模型目录，请手动添加"); else catalogVisible.value = true;
  } catch (e) {
    fail(e);
  } finally {
    catalogLoading.value = false;
  }
}

function customForm(params: Record<string, unknown> = {}): CustomProtocolForm {
  const fields = (params.requestFields && typeof params.requestFields === 'object' ? params.requestFields : {}) as Record<string, unknown>;
  const fixed = (params.fixedParams && typeof params.fixedParams === 'object' ? params.fixedParams : {}) as Record<string, unknown>;
  const defaults = (params.parameterDefaults && typeof params.parameterDefaults === 'object' ? params.parameterDefaults : {}) as Record<string, unknown>;
  const requestFixed = Object.fromEntries(Object.entries(fixed).filter(([key]) => !['steps', 'guidanceScale', 'seed'].includes(key)));
  const field = (key: string, fallback: string) => String(Object.hasOwn(fields, key) ? fields[key] ?? '' : fallback);
  return {
    endpoint: String(params.endpoint ?? 'api/generate'),
    probePath: String(params.probePath ?? 'health'),
    promptField: field('prompt', 'prompt'),
    negativePromptField: field('negativePrompt', 'negative_prompt'),
    widthField: field('width', 'width'),
    heightField: field('height', 'height'),
    stepsField: field('steps', 'steps'),
    guidanceScaleField: field('guidanceScale', 'guidance_scale'),
    seedField: field('seed', 'seed'),
    defaultSteps: Number(defaults.steps ?? params.steps ?? fixed.steps ?? 40),
    defaultGuidanceScale: Number(defaults.guidanceScale ?? params.guidanceScale ?? fixed.guidanceScale ?? 4),
    defaultSeed: Number(defaults.seed ?? params.seed ?? fixed.seed ?? -1),
    fixedParamsText: JSON.stringify(requestFixed, null, 2),
    responseBase64Path: String(params.responseBase64Path ?? 'image_base64'),
    responseUrlPath: String(params.responseUrlPath ?? 'url'),
    responseMimeType: String(params.responseMimeType ?? 'image/png')
  };
}

function changeRouteAdapter(route: RouteForm) {
  if (route.adapterType === 'custom-image-json') route.custom = route.custom || customForm();
  else delete route.custom;
}

function routeParams(route: RouteForm) {
  if (route.adapterType !== 'custom-image-json' || !route.custom) return JSON.parse(route.paramsText || '{}');
  const custom = route.custom;
  const fixedParams = JSON.parse(custom.fixedParamsText || '{}');
  if (!fixedParams || typeof fixedParams !== 'object' || Array.isArray(fixedParams)) throw Error('固定请求参数必须是 JSON 对象');
  return {
    endpoint: custom.endpoint.trim(),
    probePath: custom.probePath.trim(),
    requestFields: {
      prompt: custom.promptField.trim(),
      negativePrompt: custom.negativePromptField.trim(),
      width: custom.widthField.trim(),
      height: custom.heightField.trim(),
      steps: custom.stepsField.trim(),
      guidanceScale: custom.guidanceScaleField.trim(),
      seed: custom.seedField.trim()
    },
    parameterDefaults: {
      steps: custom.defaultSteps,
      guidanceScale: custom.defaultGuidanceScale,
      seed: custom.defaultSeed
    },
    fixedParams,
    responseBase64Path: custom.responseBase64Path.trim(),
    responseUrlPath: custom.responseUrlPath.trim(),
    responseMimeType: custom.responseMimeType.trim() || 'image/png'
  };
}

function setPreviewPath(target: Record<string, unknown>, path: string, value: unknown) {
  const parts = path.replace(/\[(\d+)\]/g, '.$1').split('.').map(part => part.trim()).filter(Boolean);
  if (!parts.length) return;
  if (parts.some(part => ['__proto__', 'constructor', 'prototype'].includes(part))) throw Error('请求字段路径无效');
  let current = target;
  for (const part of parts.slice(0, -1)) {
    if (!current[part] || typeof current[part] !== 'object' || Array.isArray(current[part])) current[part] = {};
    current = current[part] as Record<string, unknown>;
  }
  current[parts[parts.length - 1]!] = value;
}

function customPreview(route: RouteForm) {
  if (!route.custom) return '';
  try {
    const params = routeParams(route);
    const requestFields = params.requestFields as Record<string, string>;
    const example: Record<string, unknown> = structuredClone(params.fixedParams as Record<string, unknown>);
    const defaults = params.parameterDefaults as Record<string, unknown>;
    const values: Record<string, unknown> = {
      prompt: '示例提示词',
      negativePrompt: '',
      width: 1024,
      height: 1024,
      steps: defaults.steps,
      guidanceScale: defaults.guidanceScale,
      seed: defaults.seed
    };
    for (const [key, path] of Object.entries(requestFields)) if (path) setPreviewPath(example, path, values[key]);
    return JSON.stringify({
      method: 'POST',
      path: params.endpoint,
      body: example,
      result: {base64: params.responseBase64Path, url: params.responseUrlPath}
    }, null, 2);
  } catch (error) {
    return '请求参数 JSON 无效：' + (error instanceof Error ? error.message : String(error));
  }
}

function editModel(model?: ModelRecord) {
  modelForm.value = {
    id: model?.id || "",
    displayName: model?.displayName || "",
    modelKey: model?.modelKey || "",
    enabled: model?.enabled ?? true,
    routes: (model?.routes || [{
      taskType: taskType.value,
      adapterType: defaultAdapter(),
      params: {},
      enabled: true
    }]).map(r => ({
      taskType: r.taskType,
      adapterType: r.adapterType,
      enabled: r.enabled,
      paramsText: JSON.stringify(r.params, null, 2),
      baseUrlOverride: r.baseUrlOverride || "", ...(r.adapterType === 'custom-image-json' ? {custom: customForm(r.params)} : {})
    }))
  };
  modelVisible.value = true;
}

function visionMode(paramsText: string) {
  try {
    const params = JSON.parse(paramsText || '{}');
    return params?.vision === true ? 'yes' : params?.vision === false ? 'no' : 'auto';
  } catch {
    return 'auto';
  }
}

function setVisionMode(route: { paramsText: string }, value: string) {
  try {
    const params = JSON.parse(route.paramsText || '{}');
    if (!params || typeof params !== 'object' || Array.isArray(params)) throw Error('参数需为 JSON 对象');
    if (value === 'auto') delete params.vision; else params.vision = value === 'yes';
    route.paramsText = JSON.stringify(params, null, 2);
  } catch {
    ElMessage.error('请先修正参数 JSON，再设置图片理解能力');
  }
}

async function saveModel() {
  saving.value = true;
  try {
    const data = {
      ...modelForm.value,
      routes: modelForm.value.routes.map(r => ({
        taskType: r.taskType,
        adapterType: r.adapterType,
        enabled: r.enabled,
        params: routeParams(r),
        baseUrlOverride: r.baseUrlOverride || undefined
      }))
    };
    if (modelForm.value.id) await updateModel(modelForm.value.id, data); else await addProviderModel(form.value.id, data);
    await refresh();
    modelVisible.value = false;
    ElMessage.success("模型已保存");
  } catch (e) {
    fail(e);
  } finally {
    saving.value = false;
  }
}

async function importCatalog() {
  saving.value = true;
  try {
    for (const item of catalogItems.value.filter(i => i.selected)) {
      await addProviderModel(form.value.id, {
        displayName: item.displayName,
        modelKey: item.modelKey,
        routes: [{
          taskType: taskType.value,
          adapterType: probeAdapter.value,
          params: probeAdapter.value === "comfyui-checkpoint-image" ? {checkpoint: item.modelKey} : {},
          enabled: true
        }]
      });
    }
    await refresh();
    catalogVisible.value = false;
  } catch (e) {
    fail(e);
  } finally {
    saving.value = false;
  }
}

async function setDefault() {
  try {
    defaults.value = await saveModelDefaults({[taskType.value]: defaults.value[taskType.value]});
    window.dispatchEvent(new Event("model-settings-changed"));
  } catch (e) {
    fail(e);
  }
}

async function setModelDefault(model: ModelRecord) {
  try {
    await saveModelDefaults({[taskType.value]: model.id});
    await refresh();
    ElMessage.success("默认模型已保存");
  } catch (e) {
    fail(e);
  }
}

async function toggleProvider(provider: ModelProvider) {
  try {
    await updateModelProvider(provider.id, {enabled: !provider.enabled});
    await refresh();
  } catch (e) {
    fail(e);
  }
}

async function removeProvider(provider: ModelProvider) {
  try {
    await ElMessageBox.confirm("删除连接「" + provider.name + "」？有引用时只能停用。", "删除供应商", {type: "warning"});
    await deleteModelProvider(provider.id);
    await refresh();
  } catch (e) {
    if (e !== "cancel" && e !== "close") fail(e);
  }
}

async function removeModel(model: ModelRecord) {
  try {
    await ElMessageBox.confirm("删除模型「" + model.displayName + "」？有引用时请停用。", "删除模型", {type: "warning"});
    await deleteModel(model.id);
    await refresh();
  } catch (e) {
    if (e !== "cancel" && e !== "close") fail(e);
  }
}
</script>

<style>
.settingsDialog.el-dialog {
  --el-dialog-bg-color: var(--h3-surface);
  --el-dialog-padding-primary: 0;
  overflow: hidden;
  border: 1px solid var(--h3-border);
  border-radius: 12px;
  background: var(--h3-surface);
  box-shadow: 0 24px 80px rgb(0 0 0 / 48%);
}

.settingsDialog .el-dialog__header, .settingsDialog .el-dialog__body, .settingsDialog .el-dialog__footer {
  padding: 0;
}

.settingsLayout {
  display: flex;
  min-height: min(650px, 82vh);
  max-height: 92vh;
  color: var(--h3-text);
}

.settingsSidebar {
  display: flex;
  flex: 0 0 180px;
  flex-direction: column;
  padding: 22px 12px 18px;
  border-right: 1px solid var(--h3-border);
  background: var(--h3-bg-sidebar);
}

.settingsNavTitle {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 0 10px 24px;
  color: var(--h3-text);
}

.settingsNavTitle svg {
  color: var(--h3-text-secondary);
}

.settingsNavTitle strong {
  font-size: 13px;
  font-weight: 550;
}

.settingsNavGroup {
  padding: 0 10px 7px;
  color: var(--h3-text-muted);
  font-size: 10px;
}

.settingsNav {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.settingsNav button {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 10px 11px;
  border: 0;
  border-radius: 7px;
  color: var(--h3-text-secondary);
  background: transparent;
  text-align: left;
  cursor: pointer;
}

.settingsNav button:hover {
  color: var(--h3-text);
  background: var(--h3-surface-hover);
}

.settingsNav button.active {
  color: var(--h3-accent);
  background: var(--h3-accent-soft);
}

.settingsNav button.active svg {
  color: var(--h3-accent);
}

.settingsSidebarFoot {
  margin-top: auto;
  padding: 0 10px;
  color: var(--h3-text-muted);
  font-size: 11px;
  line-height: 1.6;
}

.settingsSidebarFoot span {
  color: var(--h3-text-muted);
}

.settingsContent {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  background: var(--h3-surface);
}

.settingsTopbar {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  padding: 30px 34px 22px;
  border-bottom: 1px solid var(--h3-border);
}

.settingsTopbar h2 {
  margin: 0;
  font-size: 20px;
  font-weight: 650;
  letter-spacing: .01em;
}

.settingsTopbar p {
  margin: 8px 0 0;
  color: var(--h3-text-secondary);
  font-size: 12px;
}

.topbarTitle {
  min-width: 0;
}

.backButton {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin: 0 0 5px -5px;
  padding: 3px 5px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--h3-accent);
  font-size: 12px;
  cursor: pointer;
}

.backButton:hover {
  background: var(--h3-accent-soft);
}

.closeButton {
  display: grid;
  width: 32px;
  height: 32px;
  place-items: center;
  border: 0;
  border-radius: 7px;
  color: var(--h3-text-muted);
  background: transparent;
  cursor: pointer;
}

.closeButton:hover {
  color: #fff;
  background: var(--h3-surface-hover);
}

.settingsSection {
  flex: 1;
  padding: 30px 34px;
  overflow: auto;
}

.sectionTitle {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 20px;
}

.sectionTitle h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
}

.sectionTitle p {
  margin: 7px 0 0;
  color: var(--h3-text-secondary);
  font-size: 12px;
}

.providerCard {
  display: flex;
  min-height: 122px;
  flex-direction: column;
  justify-content: space-between;
  padding: 20px 18px 16px;
  border: 1px solid var(--h3-border);
  border-radius: 10px;
  background: var(--h3-surface-raised);
}

.providerHeading {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  min-width: 0;
}

.providerHeading > div {
  min-width: 0;
}

.providerCard h3 {
  margin: 0;
  color: var(--h3-text);
  font-size: 15px;
  font-weight: 650;
}

.providerCard p {
  margin: 7px 0 0;
  color: var(--h3-text-muted);
  font-size: 11px;
}

.duplicateNotice {
  display: block;
  margin-top: 6px;
  color: var(--h3-warning);
  font-size: 11px;
  line-height: 1.5
}

.providerCard footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  margin-top: 24px;
}

.providerCard footer > span {
  color: var(--h3-text-muted);
  font-size: 11px;
}

.providerCard footer > div {
  display: flex;
  gap: 16px;
}

.providerCard footer button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--h3-text-secondary);
  font-size: 11px;
  cursor: pointer;
}

.providerCard footer button:hover {
  color: var(--h3-accent);
}

.providerCard footer button.dangerText {
  color: var(--h3-danger);
}

.providerCard footer button.dangerText:hover {
  color: var(--h3-danger);
}

.addProviderButton, .emptyAddButton {
  display: flex;
  width: 100%;
  min-height: 34px;
  align-items: center;
  justify-content: center;
  gap: 6px;
  margin-top: 20px;
  border: 1px solid var(--h3-border-strong);
  border-radius: 6px;
  background: transparent;
  color: var(--h3-text-secondary);
  font-size: 11px;
  cursor: pointer;
}

.addProviderButton:hover, .emptyAddButton:hover {
  border-color: var(--h3-accent);
  color: var(--h3-accent);
}

.emptyAddButton {
  width: auto;
  min-width: 140px;
  padding: 0 16px;
}

.connectionBadge {
  flex: 0 0 auto;
  padding: 5px 9px;
  border: 1px solid var(--h3-border);
  border-radius: 999px;
  color: var(--h3-text-muted);
  font-size: 11px;
}

.connectionBadge.ok {
  border-color: var(--h3-success-border);
  color: var(--h3-success);
  background: var(--h3-success-soft);
}

.connectionBadge.warning {
  border-color: var(--h3-warning-border);
  color: var(--h3-warning);
  background: var(--h3-warning-soft);
}

.modelCard {
  margin-top: 24px;
  padding: 20px;
  border: 1px solid var(--h3-border);
  border-radius: 10px;
  background: var(--h3-surface-raised);
}

.fieldLabel {
  display: block;
  margin-bottom: 9px;
  color: var(--h3-text);
  font-size: 13px;
  font-weight: 550;
}

.urlRow {
  display: flex;
  gap: 10px;
}

.urlRow .el-input {
  flex: 1;
}

.settingsDialog .el-input__wrapper {
  border: 1px solid var(--h3-border);
  background: var(--h3-surface-input);
  box-shadow: none;
}

.settingsDialog .el-input__wrapper.is-focus {
  border-color: var(--h3-accent);
  box-shadow: 0 0 0 1px var(--h3-accent);
}

.settingsDialog .el-input__inner {
  color: var(--h3-text);
}

.fieldHint {
  margin: 11px 0 0;
  color: var(--h3-text-secondary);
  font-size: 11px;
  line-height: 1.6;
}

.fieldHint code {
  padding: 2px 4px;
  border-radius: 3px;
  color: var(--h3-text-secondary);
  background: var(--h3-surface-input);
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
}

.editorSection {
  background: var(--h3-surface);
}

.editorCard {
  max-width: 720px;
  padding: 20px;
  border: 1px solid var(--h3-border);
  border-radius: 9px;
  background: var(--h3-surface-raised);
}

.editorCard > .fieldLabel {
  margin-top: 26px;
}

.editorCard > .sectionTitle {
  margin-bottom: 5px;
}

.readOnlyModel {
  display: grid;
  grid-template-columns: 110px minmax(0, 1fr);
  align-items: baseline;
  gap: 10px 16px;
  margin-top: 24px;
  padding: 15px;
  border: 1px solid var(--h3-border);
  border-radius: 7px;
  background: var(--h3-surface);
}

.readOnlyModel > span {
  color: var(--h3-text-muted);
  font-size: 11px;
}

.readOnlyModel > strong {
  color: var(--h3-text);
  font-size: 12px;
  font-weight: 550;
}

.readOnlyModel p {
  grid-column: 1 / -1;
  margin: 5px 0 0;
  color: var(--h3-text-muted);
  font-size: 11px;
  line-height: 1.6;
}

.compactEmpty {
  margin: 40px auto 20px;
}

.healthCard {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 14px;
  padding: 14px 16px;
  border: 1px solid var(--h3-warning-border);
  border-radius: 9px;
  background: var(--h3-warning-soft);
}

.healthCard.ready {
  border-color: var(--h3-success-border);
  background: var(--h3-success-soft);
}

.healthIcon {
  display: grid;
  flex: 0 0 auto;
  place-items: center;
  color: var(--h3-warning);
}

.healthCard.ready .healthIcon {
  color: var(--h3-success);
}

.healthText strong, .healthText span {
  display: block;
}

.healthText strong {
  font-size: 12px;
}

.healthText span {
  margin-top: 4px;
  color: var(--h3-text-secondary);
  font-size: 11px;
  overflow-wrap: anywhere;
}

.infoGrid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
  margin-top: 18px;
}

.infoGrid > div {
  padding: 13px 14px;
  border: 1px solid var(--h3-border);
  border-radius: 8px;
  background: var(--h3-surface-raised);
}

.infoGrid span, .infoGrid strong {
  display: block;
}

.infoGrid span {
  color: var(--h3-text-muted);
  font-size: 10px;
}

.infoGrid strong {
  margin-top: 6px;
  color: var(--h3-text-secondary);
  font-size: 11px;
  font-weight: 500;
  line-height: 1.45;
}

.emptySettings {
  display: grid;
  max-width: 450px;
  margin: 60px auto;
  place-items: center;
  text-align: center;
  color: var(--h3-text-muted);
}

.emptySettings h3 {
  margin: 15px 0 8px;
  color: var(--h3-text);
  font-size: 15px;
}

.emptySettings p {
  margin: 0;
  color: var(--h3-text-secondary);
  font-size: 12px;
  line-height: 1.7;
}

.settingsFooter {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  padding: 16px 34px;
  border-top: 1px solid var(--h3-border);
}

.saveMessage {
  margin-right: auto;
  color: var(--h3-accent);
  font-size: 11px;
}

.settingsFooter .el-button {
  min-width: 82px;
}

.settingsFooter .el-button--primary {
  color: var(--h3-accent-ink);
}

@media (max-width: 680px) {
  .settingsLayout {
    flex-direction: column;
  }

  .settingsSidebar {
    flex: 0 0 auto;
    padding: 16px 12px 10px;
    border-right: 0;
    border-bottom: 1px solid var(--h3-border);
  }

  .settingsNavTitle {
    padding: 0 8px 12px;
  }

  .settingsNavGroup, .settingsSidebarFoot {
    display: none;
  }

  .settingsNav {
    flex-direction: row;
  }

  .settingsNav button {
    justify-content: center;
  }

  .settingsTopbar, .settingsSection {
    padding-left: 20px;
    padding-right: 20px;
  }

  .settingsFooter {
    padding-left: 20px;
    padding-right: 20px;
  }

  .infoGrid {
    grid-template-columns: 1fr;
  }

  .urlRow {
    flex-direction: column;
  }
}
</style>
<style scoped>
.settingsContent, .settingsSection {
  min-height: 0
}

.settingsTopbar, .settingsFooter, .settingsSection > * {
  flex-shrink: 0
}

.providerCard h3, .providerCard p {
  overflow-wrap: anywhere
}

.connectionSuggestions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0
}

.connectionSuggestions small {
  flex-basis: 100%;
  line-height: 1.6
}

.connectionSuggestions .el-button {
  margin: 0;
  max-width: 100%;
  height: auto;
  min-height: 32px;
  white-space: normal;
  overflow-wrap: anywhere
}

.duplicateNotice {
  color: var(--h3-text-secondary);
  line-height: 1.6
}

.quickSetupRow {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 16px;
  border: 1px solid var(--h3-border);
  border-radius: 9px;
  background: var(--h3-surface-raised)
}

.quickSetupRow > div {
  flex: 1
}

.quickSetupRow strong {
  font-size: 13px
}

.quickSetupRow .fieldHint {
  margin-top: 6px
}

.quickSetupRow .el-button + .el-button {
  margin-left: 0
}

@media (max-width: 760px) {
  .quickSetupRow {
    flex-wrap: wrap
  }

  .quickSetupRow > div {
    flex-basis: 100%
  }
}

.settingsSection {
  max-height: 70vh;
  display: flex;
  flex-direction: column;
  gap: 16px
}

.providerCard {
  flex-shrink: 0
}

.formGrid {
  display: grid;
  grid-template-columns:1fr 1fr;
  gap: 16px
}

.formGrid label, .routeRow label {
  display: flex;
  flex-direction: column;
  gap: 7px;
  font-size: 12px
}

.formGrid .wide {
  grid-column: 1/-1
}

.toolbar {
  display: flex;
  gap: 8px;
  margin-top: 16px;
  flex-wrap: wrap
}

.toolbar > .el-select {
  min-width: 220px;
  flex: 1
}

.defaultRow {
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: 12px
}

.defaultRow > span {
  flex: 0 0 96px
}

.defaultRow > .el-select {
  min-width: 0;
  flex: 1
}

.modelRow {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 14px 0;
  border-bottom: 1px solid var(--h3-border)
}

.modelRow > div {
  min-width: 0;
  flex: 1
}

.modelRow small {
  display: block;
  margin-top: 6px;
  color: var(--h3-text-muted);
  overflow-wrap: anywhere
}

.presetGrid {
  display: grid;
  grid-template-columns:repeat(3, 1fr);
  gap: 12px
}

.presetGrid .el-button {
  margin: 0
}

.routeRow {
  display: grid;
  gap: 12px;
  padding: 16px 0
}

.catalogList {
  max-height: 50vh;
  overflow: auto;
  display: flex;
  flex-direction: column;
  margin-top: 16px
}

.catalogList label {
  display: flex;
  align-items: center;
  gap: 10px;
  overflow-wrap: anywhere
}

.modelCard {
  margin: 0
}

.editorCard {
  max-width: none
}

@media (max-width: 680px) {
  .settingsNav {
    display: grid;
    grid-template-columns:1fr 1fr
  }

  .formGrid {
    grid-template-columns:1fr
  }

  .defaultRow {
    align-items: stretch;
    flex-direction: column
  }

  .defaultRow > span {
    flex-basis: auto
  }

  .presetGrid {
    grid-template-columns:1fr 1fr
  }

  .modelRow {
    flex-wrap: wrap
  }

  .modelRow > div {
    flex-basis: 100%
  }
}
</style>
