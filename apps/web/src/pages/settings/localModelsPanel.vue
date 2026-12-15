<template>
  <div class="localModelsPanel" v-loading="loading">
    <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon />
    <div class="localIntro"><div><h3>让模型在这台电脑上运行</h3><p>先检查电脑条件，再选择安装方案。已有服务可以直接连接。</p></div><el-button @click="emit('connect-existing')">连接已有服务</el-button></div>
    <div class="localStorage"><label for="local-model-directory">模型存储位置</label><div><el-input id="local-model-directory" v-model="directory" aria-label="模型存储位置" :disabled="locationLocked" @input="diagnostics = undefined" /><el-button :disabled="locationLocked || checking" @click="chooseDirectory">选择目录</el-button><el-button :loading="checking" :disabled="!directory" @click="check">检测电脑</el-button></div><p>模型与应用分开存放。下载开始后使用该目录继续安装，更新应用会保留模型文件。</p></div>
    <section v-if="diagnostics" class="hardwareSummary" aria-label="电脑检测结果">
      <div><span>系统</span><strong>{{ diagnostics.hardware.platform === 'win32' ? 'Windows' : diagnostics.hardware.platform }} · {{ diagnostics.hardware.arch }}</strong></div>
      <div><span>内存</span><strong>{{ formatBytes(diagnostics.hardware.ramTotal) }}<small>空闲 {{ formatBytes(diagnostics.hardware.ramFree) }}</small></strong></div>
      <div><span>磁盘可用</span><strong>{{ diagnostics.hardware.storage ? formatBytes(diagnostics.hardware.storage.freeBytes) : '尚未确认' }}</strong></div>
      <div class="gpuSummary"><span>显卡</span><strong v-for="gpu in diagnostics.hardware.gpus" :key="gpu.index">{{ gpu.name }} · {{ formatBytes(gpu.vramBytes) }}<small>驱动 {{ gpu.driver }}</small></strong><strong v-if="!diagnostics.hardware.gpus.length">未检测到受支持的 NVIDIA 显卡</strong></div>
    </section>
    <article v-for="pkg in catalog?.packages" :key="pkg.id" class="localPackage">
      <header><div><h3>{{ pkg.name }}</h3><p>{{ pkg.description }}</p></div><el-tag :type="state(pkg.id)?.phase === 'running' ? 'success' : state(pkg.id)?.phase === 'failed' ? 'danger' : 'info'">{{ phaseLabel(state(pkg.id)?.phase) }}</el-tag></header>
      <div class="packageRequirements"><span>下载 {{ formatBytes(pkg.downloadBytes) }}</span><span>约 32 GB 内存</span><span>单张约 16 GB NVIDIA 显存</span></div>
      <div v-if="compatibility(pkg.id)" class="compatibilityResult">
        <el-alert v-for="text in compatibility(pkg.id)!.blockers" :key="text" :title="text" type="warning" :closable="false" />
        <p v-for="text in compatibility(pkg.id)!.warnings" :key="text">{{ text }}</p>
        <p v-if="compatibility(pkg.id)!.supported" class="hardwareReady">已满足安装检查条件。首次使用仍需启动服务并验证实际生成。</p>
      </div>
      <div v-if="state(pkg.id)" class="installationStatus" aria-live="polite">
        <p>{{ state(pkg.id)!.message }}</p>
        <el-progress v-if="!state(pkg.id)!.installed" :percentage="progress(pkg.id)" :status="state(pkg.id)!.phase === 'failed' ? 'exception' : undefined" :stroke-width="7" />
        <small v-if="!state(pkg.id)!.installed">{{ formatBytes(state(pkg.id)!.completedBytes) }} / {{ formatBytes(state(pkg.id)!.totalBytes) }}</small>
        <p class="installPath">{{ state(pkg.id)!.directory }}</p>
        <el-alert v-if="state(pkg.id)!.error" :title="state(pkg.id)!.error!" type="error" :closable="false" show-icon />
      </div>
      <p v-if="!state(pkg.id)" class="localLicense">{{ pkg.licenseNote }} <a :href="pkg.sourceUrl" target="_blank" rel="noopener noreferrer" @click.prevent="openSource(pkg)">查看模型发布页</a></p>
      <footer>
        <template v-if="installing(pkg.id)"><el-button :loading="acting === pkg.id" @click="act(pkg.id, 'pause')">暂停安装</el-button></template>
        <template v-else-if="state(pkg.id)?.phase === 'starting'"><el-button :loading="acting === pkg.id" @click="act(pkg.id, 'stop')">停止启动</el-button></template>
        <template v-else-if="state(pkg.id)?.phase === 'running'"><el-button :disabled="!!acting" @click="act(pkg.id, 'setDefault')">设为默认视频模型</el-button><el-button :loading="acting === pkg.id" @click="act(pkg.id, 'stop')">停止服务</el-button></template>
        <template v-else-if="state(pkg.id)?.installed"><el-button type="primary" :loading="acting === pkg.id" @click="act(pkg.id, 'start')">启动并接入</el-button><el-button :disabled="!!acting" @click="install(pkg)">校验并修复</el-button></template>
        <el-button v-else type="primary" :loading="acting === pkg.id" :disabled="checking || !compatibility(pkg.id)?.supported" @click="install(pkg)">{{ state(pkg.id) ? '继续安装 / 重试' : '下载安装' }}</el-button>
        <el-button v-if="state(pkg.id)" :disabled="!!acting" @click="showLogs(pkg.id)">查看日志</el-button>
      </footer>
    </article>
    <div class="localApiFallback"><span>也可以使用供应商 API，文本、图片和视频模型可以分别配置。</span><el-button @click="emit('configure-api')">配置 API</el-button></div>
    <el-dialog v-model="confirmVisible" title="确认下载本地模型" width="min(560px, 90vw)" append-to-body :close-on-click-modal="false">
      <template v-if="selectedPackage"><p>{{ selectedPackage.name }}</p><p>完整下载约 <strong>{{ formatBytes(selectedPackage.downloadBytes) }}</strong>，另需解压与临时文件空间。已下载的内容会先校验，再继续下载。</p><p class="installPath">{{ state(selectedPackage.id)?.directory || directory + '/H3 Models/' + selectedPackage.id + '-v' + selectedPackage.version }}</p><p class="localLicense">{{ selectedPackage.licenseNote }}</p><el-checkbox v-model="consent">我已了解下载体积、存储位置和模型使用条款</el-checkbox></template>
      <template #footer><el-button @click="confirmVisible = false">取消</el-button><el-button type="primary" :disabled="!consent" :loading="!!acting" @click="confirmInstall">开始安装</el-button></template>
    </el-dialog>
    <el-dialog v-model="logsVisible" title="本地模型日志" width="min(880px, 94vw)" append-to-body><pre class="localLog">{{ logs }}</pre><template #footer><el-button @click="showLogs(logPackage)">刷新日志</el-button><el-button @click="logsVisible = false">关闭</el-button></template></el-dialog>
    <workspacePicker v-model="pickerVisible" title="选择模型存储位置" :initial-path="directory" @select="selectDirectory" />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { ElMessage } from "element-plus";
import workspacePicker from "../workspace/workspacePicker.vue";
import { checkLocalHardware, formatBytes, installLocalModel, listLocalModels, localModelAction, readLocalModelLogs, type LocalModelCatalog } from "../../lib/localModels";

const emit = defineEmits<{ 'connect-existing': []; 'configure-api': [] }>();
const catalog = ref<LocalModelCatalog>();
const directory = ref("");
const diagnostics = ref<Awaited<ReturnType<typeof checkLocalHardware>>>();
const loading = ref(true), checking = ref(false), error = ref(""), acting = ref("");
const confirmVisible = ref(false), consent = ref(false), selectedPackage = ref<LocalModelCatalog['packages'][number]>();
const logsVisible = ref(false), logs = ref(""), logPackage = ref("");
const pickerVisible = ref(false);
let disposed = false, timer: ReturnType<typeof setTimeout> | undefined;
const state = (id: string) => catalog.value?.installations.find(item => item.packageId === id);
const compatibility = (id: string) => diagnostics.value?.compatibility[id];
const locationLocked = computed(() => !!catalog.value?.installations.length);
const installing = (id: string) => ["downloading", "verifying", "extracting", "configuring"].includes(state(id)?.phase || "");
const progress = (id: string) => { const item = state(id); return item?.totalBytes ? Math.min(100, Math.round(item.completedBytes / item.totalBytes * 1000) / 10) : 0; };
const phaseLabel = (phase?: string) => ({ 'not-installed': '未安装', downloading: '下载中', verifying: '校验中', extracting: '解压中', configuring: '配置中', paused: '已暂停', installed: '安装完成', starting: '启动中', running: '运行中', stopped: '已停止', failed: '需要处理' }[phase || 'not-installed'] || phase);
const fail = (reason: unknown) => { error.value = reason instanceof Error ? reason.message : "操作失败，请重试"; };
function changed() { window.dispatchEvent(new Event("model-settings-changed")); }
async function refresh() {
  const before = catalog.value?.installations.map(item => item.phase + item.baseUrl).join();
  const next = await listLocalModels();
  if (disposed) return;
  catalog.value = next;
  if (!directory.value) directory.value = next.defaultDirectory;
  if (before !== next.installations.map(item => item.phase + item.baseUrl).join()) changed();
}
async function poll() {
  if (disposed) return;
  try { await refresh(); } catch (reason) { fail(reason); }
  if (!disposed) timer = setTimeout(poll, 1800);
}
async function check() {
  checking.value = true; error.value = "";
  try { diagnostics.value = await checkLocalHardware(directory.value); } catch (reason) { fail(reason); }
  finally { checking.value = false; }
}
async function chooseDirectory() {
  if (new URLSearchParams(location.search).get("desktop") === "1") {
    try {
      const response = await fetch("/api/desktop/choose-directory", { method: "POST" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "选择目录失败");
      if (result.path) { directory.value = result.path; diagnostics.value = undefined; await check(); }
    } catch (reason) { fail(reason); }
  } else pickerVisible.value = true;
}
function selectDirectory(path: string) { directory.value = path; diagnostics.value = undefined; pickerVisible.value = false; void check(); }
function install(pkg: LocalModelCatalog['packages'][number]) { selectedPackage.value = pkg; consent.value = false; confirmVisible.value = true; }
async function confirmInstall() {
  if (!selectedPackage.value || !consent.value || acting.value) return;
  const id = selectedPackage.value.id; acting.value = id; error.value = "";
  try { await installLocalModel(id, state(id) ? undefined : directory.value); confirmVisible.value = false; await refresh(); }
  catch (reason) { fail(reason); }
  finally { acting.value = ""; }
}
async function act(id: string, action: "pause" | "start" | "stop" | "setDefault") {
  if (acting.value) return;
  acting.value = id; error.value = "";
  try { await localModelAction(id, action); await refresh(); changed(); if (action === "setDefault") ElMessage.success("默认视频模型已保存"); }
  catch (reason) { fail(reason); }
  finally { acting.value = ""; }
}
async function showLogs(id: string) { logPackage.value = id; try { logs.value = (await readLocalModelLogs(id)).text; logsVisible.value = true; } catch (reason) { fail(reason); } }
async function openSource(pkg: LocalModelCatalog['packages'][number]) {
  if (new URLSearchParams(location.search).get("desktop") !== "1") { window.open(pkg.sourceUrl, "_blank", "noopener,noreferrer"); return; }
  try {
    const response = await fetch(`/api/desktop/model-source?packageId=${encodeURIComponent(pkg.id)}`, { method: "POST" });
    if (!response.ok) throw new Error((await response.json()).message || "无法打开模型发布页");
  } catch (reason) { fail(reason); }
}
onMounted(async () => { try { await refresh(); await check(); } catch (reason) { fail(reason); } finally { loading.value = false; if (!disposed) timer = setTimeout(poll, 1800); } });
onBeforeUnmount(() => { disposed = true; clearTimeout(timer); });
</script>

<style scoped>
.localModelsPanel{display:flex;flex-direction:column;gap:18px;min-width:0}.localIntro{display:flex;align-items:center;justify-content:space-between;gap:14px}.localIntro h3,.localPackage h3{margin:0;font-size:16px}.localIntro p,.localPackage header p,.localStorage p,.compatibilityResult p,.localLicense{color:#9ca79e;font-size:12px;line-height:1.7}.localStorage{padding:16px;border:1px solid #354037;border-radius:9px;background:#171d19}.localStorage label{display:block;font-size:13px;margin-bottom:10px}.localStorage>div{display:flex;gap:8px}.localStorage p{margin:10px 0 0}.hardwareSummary{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;padding:16px;background:#222a24;border-radius:9px}.hardwareSummary>div{display:flex;flex-direction:column;gap:8px}.hardwareSummary span{color:#99a49b;font-size:12px}.hardwareSummary strong{font-size:13px;font-weight:500}.hardwareSummary small{color:#8f9a91;display:block;margin-top:6px}.hardwareSummary .gpuSummary{grid-column:1/-1}.localPackage{border:1px solid #3b453d;border-radius:10px;padding:20px;background:#1c231e}.localPackage header{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}.localPackage header p{margin-bottom:12px}.packageRequirements{display:flex;flex-wrap:wrap;gap:8px}.packageRequirements span{font-size:11px;border-radius:5px;padding:6px 8px;color:#bccbbf;background:#2a352d}.compatibilityResult{margin-top:14px;display:grid;gap:8px}.compatibilityResult p{margin:0}.compatibilityResult .hardwareReady{color:#9dcc87}.installationStatus{margin-top:18px}.installationStatus>p{font-size:13px}.installationStatus>small{color:#96a599;font-size:11px;display:block;margin-top:7px}.installPath{overflow-wrap:anywhere;color:#8e9a91;font-size:12px;line-height:1.6}.localPackage footer{display:flex;flex-wrap:wrap;gap:8px;margin-top:18px}.localPackage footer .el-button{margin:0}.localLicense a{color:#89bdf0}.localApiFallback{display:flex;align-items:center;gap:16px;justify-content:space-between;color:#a5b1a8;font-size:12px;line-height:1.7}.localLog{white-space:pre-wrap;overflow-wrap:anywhere;max-height:60vh;overflow:auto;padding:16px;background:#111612;color:#bcd2c1;font:12px/1.6 ui-monospace,monospace}@media(max-width:680px){.localIntro,.localApiFallback{align-items:flex-start;flex-direction:column}.localStorage>div{flex-wrap:wrap}.hardwareSummary{grid-template-columns:1fr}.localPackage{padding:14px}}
</style>
