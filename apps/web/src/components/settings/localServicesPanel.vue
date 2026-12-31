<template>
  <section class="localServiceSection" aria-label="已连接的本地服务">
    <header class="serviceSectionHeader">
      <div><h3>已连接的本地服务</h3>
        <p>管理已保存的本地与自建服务，读取模型后按用途接入。</p></div>
      <el-button type="primary" plain @click="emit('connect-existing')">连接已有服务</el-button>
    </header>
    <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon/>
    <div class="serviceList" v-loading="loading">
      <p v-if="!providers.length && !loading" class="serviceEmpty">尚未保存本地服务。先在 Ollama、LM Studio 或 ComfyUI
        中启动模型，再连接服务地址。</p>
      <article v-for="group in serviceGroups" :key="group.baseUrl" class="localServiceCard"
               :data-service-url="group.baseUrl"
               :data-provider-id="group.providers.length === 1 ? group.providers[0]!.id : undefined">
        <header>
          <div><h4>{{ group.name }}</h4>
            <p class="serviceAddress">{{ group.baseUrl }}</p></div>
          <div class="serviceBadges">
            <el-tag v-if="group.providers.every(provider => !provider.enabled)" type="info">已停用</el-tag>
            <el-tag :type="groupStatus(group).type">{{ groupStatus(group).label }}</el-tag>
          </div>
        </header>
        <div class="serviceMeta"><span>{{
            group.providers.every(provider => provider.location === 'self-hosted') ? '自建服务' : '本地服务'
          }}</span><span>已配置 {{
            configuredServiceModelCount(group.providers)
          }} 种模型</span><span>{{ purposeLabels(group.providers) }}</span></div>
        <template v-if="group.providers.length > 1">
          <p class="serviceGroupHint">
            同一地址的连接记录已归在一起；每条记录保留各自的认证和启停设置，已有项目仍使用原来的选择。</p>
          <div class="serviceGroupSummary">
            <el-button text :aria-expanded="!!expandedGroups[group.baseUrl]"
                       @click="expandedGroups[group.baseUrl] = !expandedGroups[group.baseUrl]">
              {{ expandedGroups[group.baseUrl] ? '收起连接记录' : `展开 ${group.providers.length} 条连接记录` }}
            </el-button>
            <span role="status">{{ connectionSummary(group) }}</span></div>
        </template>
        <div v-if="group.providers.length === 1 || expandedGroups[group.baseUrl]" class="serviceConnections"
             :class="{ grouped: group.providers.length > 1 }">
          <section v-for="(provider, index) in group.providers" :key="provider.id" class="serviceConnection"
                   :data-provider-id="provider.id">
            <header v-if="group.providers.length > 1"><strong>连接 {{ index + 1 }} · {{ provider.name }}</strong>
              <div class="serviceBadges">
                <el-tag v-if="!provider.enabled" type="info" size="small">已停用</el-tag>
                <el-tag :type="statusType(provider.id)" size="small">{{ statusLabel(provider.id) }}</el-tag>
              </div>
            </header>
            <div class="serviceMeta"><span>{{
                authenticationLabel(provider)
              }}</span><span>{{ enabledServiceModelCount(provider, adapters) }} 个已启用模型</span></div>
            <p v-if="checks[provider.id]?.message" class="serviceCheckMessage" role="status">
              {{ checks[provider.id]?.message }}</p>
            <footer>
              <small>{{
                  checks[provider.id]?.checkedAt ? '上次检测 ' + checkedTime(checks[provider.id]!.checkedAt!) : '检测连接不会发起生成'
                }}</small>
              <div>
                <el-button size="small" :loading="checking[provider.id]" :disabled="!sources(provider).length"
                           @click="check(provider)">检测连接
                </el-button>
                <el-button size="small" :disabled="!sources(provider).length || checking[provider.id] || !!toggling"
                           @click="openCatalog(provider)">读取模型
                </el-button>
                <el-button size="small" :loading="toggling === provider.id"
                           :disabled="!!toggling && toggling !== provider.id" @click="toggle(provider)">
                  {{ provider.enabled ? '停用' : '启用' }}
                </el-button>
              </div>
            </footer>
            <p v-if="!sources(provider).length" class="serviceCheckMessage">
              请先在对应的文本、图片或媒体设置中为此连接配置模型接口。</p>
          </section>
        </div>
      </article>
    </div>
    <div class="serviceRefresh">
      <el-button text :loading="loading" @click="reloadAndCheck">刷新服务列表</el-button>
      <span>已配置模型按模型 ID 去重统计；“已启用”表示配置开关，连接状态以检测结果为准。</span></div>

    <el-dialog v-model="catalogVisible" class="localServiceCatalog" title="从服务接入模型"
               width="min(700px, calc(100vw - 24px))" append-to-body :close-on-click-modal="false"
               :close-on-press-escape="!saving" :show-close="!saving">
      <template v-if="selectedProvider">
        <p class="catalogProvider">{{ selectedProvider.name }} · {{ selectedProvider.baseUrl }}</p>
        <label class="catalogSource">模型用途与接口
          <el-select v-model="sourceKey" aria-label="本地服务模型用途" :disabled="catalogLoading || saving"
                     @change="readCatalog">
            <el-option v-for="source in sources(selectedProvider)" :key="source.key" :value="source.key"
                       :label="taskLabel(source.taskType) + ' · ' + source.label + (source.baseUrlOverride ? ' · ' + source.baseUrlOverride : '')"/>
          </el-select>
        </label>
        <el-alert v-if="catalogError" :title="catalogError" type="error" :closable="false" show-icon/>
        <p class="catalogHint">
          服务目录可能包含不同用途的模型，请选择支持当前用途的模型。接入后可在相应的模型分类中选择；已有默认模型会保留。</p>
        <el-input v-model="query" placeholder="搜索模型名称或 ID" aria-label="搜索本地服务模型" :disabled="saving"/>
        <div v-loading="catalogLoading" class="serviceCatalogList">
          <label v-for="item in filteredCatalog" :key="item.modelKey" class="serviceCatalogItem">
            <el-checkbox v-model="item.selected" :disabled="saving || alreadyConnected(item.modelKey)"/>
            <span><strong>{{ item.displayName }}</strong><small>{{ item.modelKey }}</small></span>
            <el-tag v-if="alreadyConnected(item.modelKey)" size="small" type="info">已接入</el-tag>
          </label>
          <p v-if="!catalogLoading && !filteredCatalog.length" class="serviceEmpty">
            {{ query ? '没有匹配的模型。' : '服务未返回可接入的模型，请先在运行环境中加载模型后重试。' }}</p>
        </div>
      </template>
      <template #footer>
        <el-button :disabled="saving" @click="catalogVisible = false">关闭</el-button>
        <el-button :loading="catalogLoading" :disabled="saving" @click="readCatalog">重新读取</el-button>
        <el-button type="primary" :loading="saving" :disabled="catalogLoading || !selectedCount" @click="importModels">
          接入所选模型{{ selectedCount ? `（${selectedCount}）` : '' }}
        </el-button>
      </template>
    </el-dialog>
  </section>
</template>

<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, ref} from "vue";
import {ElMessage} from "element-plus";
import {
  catalogModelInput,
  configuredServiceModelCount,
  enabledServiceModelCount,
  groupLocalServices,
  localServiceFailure,
  localServiceSources,
  type LocalServiceConnectionCheck,
  type LocalServiceGroup,
  type LocalServiceSource
} from "../../lib/localServiceModels";
import {
  addProviderModel,
  getModelSetup,
  listModelAdapters,
  listModelProviders,
  probeProvider,
  readProviderCatalog,
  updateModel,
  updateModelProvider,
  type ConnectionPreset,
  type ModelAdapterInfo,
  type ModelProvider,
  type ModelRecord,
  type ModelTaskType
} from "../../api/workspace";

const emit = defineEmits<{ 'connect-existing': []; changed: [] }>();
const providers = ref<ModelProvider[]>([]), adapters = ref<ModelAdapterInfo[]>([]),
    presets = ref<ConnectionPreset[]>([]);
const loading = ref(true), error = ref(""), toggling = ref("");
const checking = ref<Record<string, boolean>>({}), checks = ref<Record<string, LocalServiceConnectionCheck>>({});
const expandedGroups = ref<Record<string, boolean>>({});
const serviceGroups = computed(() => groupLocalServices(providers.value));
const catalogVisible = ref(false), catalogLoading = ref(false), saving = ref(false), catalogError = ref("");
const selectedProviderId = ref(""), sourceKey = ref(""), query = ref("");
const catalogItems = ref<Array<{ modelKey: string; displayName: string; selected: boolean }>>([]);
const selectedProvider = computed(() => providers.value.find(provider => provider.id === selectedProviderId.value));
const sources = (provider: ModelProvider) => localServiceSources(provider, presets.value, adapters.value);
const selectedSource = computed(() => selectedProvider.value && sources(selectedProvider.value).find(source => source.key === sourceKey.value));
const filteredCatalog = computed(() => catalogItems.value.filter(item => `${item.displayName} ${item.modelKey}`.toLowerCase().includes(query.value.toLowerCase())));
const alreadyConnected = (modelKey: string) => !!selectedProvider.value?.models.some(model => model.modelKey === modelKey && model.routes.some(route => route.taskType === selectedSource.value?.taskType));
const selectedCount = computed(() => catalogItems.value.filter(item => item.selected && !alreadyConnected(item.modelKey)).length);
const taskLabel = (task: ModelTaskType) => ({text: "文本", image: "图片", video: "视频"}[task]);
const purposeLabels = (connections: ModelProvider[]) => [...new Set(connections.flatMap(provider => sources(provider).map(source => taskLabel(source.taskType))))].join(' / ') || '接口待配置';
const authenticationLabel = (provider: ModelProvider) => provider.credentialConfigured ? '已保存认证信息' : provider.authType === 'none' ? '未配置访问密钥' : '访问密钥待填写';
const message = (reason: unknown) => reason instanceof Error ? reason.message : "操作失败，请重试";
const checkedTime = (value: number) => new Date(value).toLocaleTimeString([], {hour: "2-digit", minute: "2-digit"});
let disposed = false, loadVersion = 0, catalogVersion = 0;

function statusLabel(id: string) {
  if (checking.value[id]) return "检测中";
  const result = checks.value[id];
  return !result ? "未检测" : result.partial ? "部分接口异常" : result.authentication === "failed" ? "认证失败" : result.endpoint !== "passed" ? "连接失败" : result.ready === false ? "模型待就绪" : "检测通过";
}

function statusType(id: string) {
  const result = checks.value[id];
  return checking.value[id] || !result ? "info" : result.partial ? "warning" : result.endpoint !== "passed" ? "danger" : result.ready === false ? "warning" : "success";
}

function groupStatus(group: LocalServiceGroup): { label: string; type: 'info' | 'danger' | 'warning' | 'success' } {
  const ids = group.providers.map(provider => provider.id);
  if (ids.length === 1) return {label: statusLabel(ids[0]!), type: statusType(ids[0]!)};
  if (ids.some(id => checking.value[id])) return {label: '检测中', type: 'info'};
  const labels = ids.map(statusLabel);
  if (new Set(labels).size === 1) return {label: labels[0]!, type: statusType(ids[0]!)};
  if (ids.every(id => statusType(id) === 'danger')) return {label: '所有连接均失败', type: 'danger'};
  if (labels.includes('连接失败') || labels.includes('认证失败') || labels.includes('部分接口异常')) return {
    label: '部分连接异常',
    type: 'warning'
  };
  return {label: labels.includes('未检测') ? '部分未检测' : '部分模型待就绪', type: 'warning'};
}

function connectionSummary(group: LocalServiceGroup) {
  const counts = new Map<string, number>();
  for (const provider of group.providers) {
    const label = statusLabel(provider.id);
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  return [...counts].map(([label, count]) => `${count} 条${label}`).join(' · ');
}

function connectionInput(provider: ModelProvider, source: LocalServiceSource) {
  return {
    providerId: provider.id, adapterType: source.adapterType, modelKey: source.fixedModelKey || source.probeModelKey,
    ...(source.baseUrlOverride ? {draft: {baseUrl: source.baseUrlOverride}} : {})
  };
}

async function load() {
  const version = ++loadVersion;
  loading.value = true;
  error.value = "";
  try {
    const [connections, availableAdapters, setup] = await Promise.all([listModelProviders(), listModelAdapters(), getModelSetup()]);
    if (disposed || version !== loadVersion) return false;
    const local = connections.filter(provider => provider.location === "local" || provider.location === "self-hosted");
    for (const provider of local) {
      const previous = providers.value.find(item => item.id === provider.id);
      if (!previous || JSON.stringify(previous) !== JSON.stringify(provider)) delete checks.value[provider.id];
    }
    providers.value = local;
    adapters.value = availableAdapters;
    presets.value = setup.presets;
    return true;
  } catch (reason) {
    if (!disposed && version === loadVersion) error.value = message(reason);
  } finally {
    if (version === loadVersion) loading.value = false;
  }
}

async function check(provider: ModelProvider) {
  const available = sources(provider);
  if (!available.length || checking.value[provider.id] || disposed) return;
  const version = loadVersion;
  checking.value[provider.id] = true;
  try {
    const results = await Promise.all(available.map(async source => {
      try {
        return await probeProvider(connectionInput(provider, source));
      } catch (reason) {
        return localServiceFailure(reason, provider);
      }
    }));
    if (disposed || version !== loadVersion || providers.value.find(item => item.id === provider.id)?.baseUrl !== provider.baseUrl) return;
    const passed = results.filter(result => result.endpoint === "passed");
    const ready = results.filter(result => result.endpoint === "passed" && result.ready !== false);
    checks.value[provider.id] = available.length === 1 ? results[0]! : {
      endpoint: passed.length === available.length ? "passed" : "failed",
      ready: ready.length === available.length,
      checkedAt: Date.now(),
      partial: passed.length > 0 && passed.length < available.length,
      authentication: results.some(result => result.authentication === "failed") ? "failed" : "unknown",
      message: available.map((source, index) => `${taskLabel(source.taskType)}：${results[index]?.message || '检测完成'}`).join('；'),
    };
  } finally {
    checking.value[provider.id] = false;
    const current = providers.value.find(item => item.id === provider.id);
    if (!disposed && !loading.value && version !== loadVersion && current) void check(current);
  }
}

async function reloadAndCheck() {
  if (!await load() || disposed || error.value) return;
  // Keep opening settings lightweight even when many connections are saved.
  const queue = [...providers.value];
  await Promise.all(Array.from({length: Math.min(2, queue.length)}, async () => {
    while (queue.length && !disposed) {
      const provider = queue.shift();
      if (provider) await check(provider);
    }
  }));
}

async function toggle(provider: ModelProvider) {
  if (toggling.value) return;
  toggling.value = provider.id;
  error.value = "";
  try {
    const updated = await updateModelProvider(provider.id, {enabled: !provider.enabled});
    providers.value = providers.value.map(item => item.id === updated.id ? updated : item);
    emit("changed");
  } catch (reason) {
    error.value = message(reason);
  } finally {
    toggling.value = "";
  }
}

function openCatalog(provider: ModelProvider) {
  selectedProviderId.value = provider.id;
  sourceKey.value = sources(provider)[0]?.key || "";
  query.value = "";
  catalogError.value = "";
  catalogItems.value = [];
  catalogVisible.value = true;
  void readCatalog();
}

async function readCatalog() {
  const provider = selectedProvider.value, source = selectedSource.value;
  if (!provider || !source || saving.value) return;
  const version = ++catalogVersion;
  catalogLoading.value = true;
  catalogError.value = "";
  catalogItems.value = [];
  try {
    let items: Array<{ modelKey: string; displayName: string }>;
    if (source.fixedModelKey) {
      // H3 and Qwen have fixed execution contracts, not a generic checkpoint catalog.
      const result = await probeProvider(connectionInput(provider, source));
      if (result.endpoint !== "passed" || result.ready === false) throw new Error(result.message || "模型尚未就绪");
      items = [{modelKey: source.fixedModelKey, displayName: source.fixedModelName || source.fixedModelKey}];
    } else items = await readProviderCatalog(connectionInput(provider, source));
    if (disposed || version !== catalogVersion) return;
    catalogItems.value = [...new Map(items.filter(item => typeof item.modelKey === "string" && item.modelKey.trim()).map(item => [item.modelKey, {
      ...item,
      selected: false
    }])).values()];
  } catch (reason) {
    if (!disposed && version === catalogVersion) catalogError.value = localServiceFailure(reason, provider).message || message(reason);
  } finally {
    if (version === catalogVersion) catalogLoading.value = false;
  }
}

async function importModels() {
  let provider = selectedProvider.value;
  const source = selectedSource.value;
  if (!provider || !source || saving.value || !selectedCount.value) return;
  saving.value = true;
  catalogError.value = "";
  const previousUrl = provider.baseUrl;
  let added = 0;
  try {
    // Read the latest record so another settings view cannot cause duplicate models.
    provider = (await listModelProviders()).find(item => item.id === provider!.id);
    if (!provider) throw new Error("该服务连接已被删除，请刷新列表");
    if (provider.baseUrl !== previousUrl || !sources(provider).some(item => item.key === source.key)) throw new Error("服务配置已更新，请重新读取模型后再接入");
    for (const item of catalogItems.value.filter(item => item.selected)) {
      const change = catalogModelInput(provider, source, item);
      if (!change) {
        item.selected = false;
        continue;
      }
      const model: ModelRecord = change.id ? await updateModel(change.id, change.input) : await addProviderModel(provider.id, change.input);
      provider = {...provider, models: [...provider.models.filter(existing => existing.id !== model.id), model]};
      providers.value = providers.value.map(existing => existing.id === provider!.id ? provider! : existing);
      item.selected = false;
      added++;
    }
    catalogVisible.value = false;
    ElMessage.success(added ? `已接入 ${added} 个模型，默认选择已保留` : "所选模型已接入");
  } catch (reason) {
    catalogError.value = `${added ? `已接入 ${added} 个模型；` : ''}${message(reason)}`;
  } finally {
    saving.value = false;
    if (added) emit("changed");
  }
}

function settingsChanged() {
  void reloadAndCheck();
}

onMounted(() => {
  window.addEventListener("model-settings-changed", settingsChanged);
  void reloadAndCheck();
});
onBeforeUnmount(() => {
  disposed = true;
  loadVersion++;
  catalogVersion++;
  window.removeEventListener("model-settings-changed", settingsChanged);
});
</script>

<style scoped>
.serviceConnection > header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
  flex-wrap: wrap
}

.serviceConnection > header strong {
  font-size: 12px;
  font-weight: 500;
  overflow-wrap: anywhere;
  min-width: 0
}

.serviceConnections.grouped {
  display: grid;
  gap: 14px;
  margin-top: 10px
}

.grouped .serviceConnection {
  padding: 14px;
  border: 1px solid var(--h3-border);
  border-radius: 8px;
  background: var(--h3-surface);
  min-width: 0
}

.serviceGroupHint {
  margin: 12px 0 0;
  font-size: 12px;
  color: var(--h3-text-secondary);
  line-height: 1.7
}

.serviceGroupSummary {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 8px
}

.serviceGroupSummary > span {
  font-size: 12px;
  color: var(--h3-text-secondary)
}

.localServiceSection {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0
}

.serviceSectionHeader, .localServiceCard > header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 14px
}

.serviceSectionHeader h3 {
  margin: 0;
  font-size: 16px
}

.serviceSectionHeader p, .catalogHint {
  margin: 8px 0 0;
  color: var(--h3-text-secondary);
  font-size: 12px;
  line-height: 1.7
}

.serviceList {
  display: grid;
  gap: 12px;
  min-height: 42px
}

.localServiceCard {
  padding: 18px;
  border: 1px solid var(--h3-border);
  border-radius: 10px;
  background: var(--h3-surface);
  min-width: 0
}

.localServiceCard h4 {
  margin: 0;
  font-size: 14px;
  overflow-wrap: anywhere
}

.serviceAddress, .catalogProvider {
  margin: 8px 0 0;
  color: var(--h3-text-secondary);
  font-size: 12px;
  overflow-wrap: anywhere
}

.localServiceCard > header > div:first-child {
  min-width: 0
}

.serviceBadges {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  flex-shrink: 0
}

.serviceMeta {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 16px;
  margin-top: 14px;
  color: var(--h3-text-secondary);
  font-size: 12px
}

.serviceCheckMessage {
  margin: 12px 0 0;
  color: var(--h3-text-secondary);
  font-size: 12px;
  line-height: 1.7;
  overflow-wrap: anywhere
}

.localServiceCard footer {
  display: flex;
  gap: 12px;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  margin-top: 14px
}

.localServiceCard footer > div {
  display: flex;
  gap: 8px;
  flex-wrap: wrap
}

.localServiceCard .el-button {
  margin: 0
}

.localServiceCard small {
  font-size: 11px;
  color: var(--h3-text-muted)
}

.serviceEmpty {
  margin: 0;
  padding: 16px;
  background: var(--h3-surface-input);
  border-radius: 8px;
  color: var(--h3-text-secondary);
  font-size: 12px;
  line-height: 1.8
}

.serviceRefresh {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap
}

.serviceRefresh > span {
  font-size: 11px;
  color: var(--h3-text-muted)
}

.catalogSource {
  display: grid;
  gap: 8px;
  margin: 18px 0;
  font-size: 12px
}

.catalogHint {
  margin: 12px 0
}

.serviceCatalogList {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 40vh;
  min-height: 80px;
  overflow: auto;
  margin-top: 12px
}

.serviceCatalogItem {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px
}

.serviceCatalogItem > span {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere
}

.serviceCatalogItem strong {
  display: block;
  font-size: 13px;
  font-weight: 500
}

.serviceCatalogItem small {
  display: block;
  margin-top: 4px;
  color: var(--h3-text-secondary);
  font-size: 11px
}

@media (max-width: 680px) {
  .serviceSectionHeader {
    flex-direction: column
  }

  .localServiceCard {
    padding: 14px
  }

  .localServiceCard > header {
    flex-wrap: wrap
  }

  .localServiceCard footer {
    align-items: flex-start;
    flex-direction: column
  }
}
</style>
