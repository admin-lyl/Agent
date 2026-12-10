<template>
  <el-dialog v-model="visible" class="settingsDialog" width="min(960px, calc(100vw - 24px))" top="5vh" append-to-body :show-close="false" :close-on-click-modal="false" destroy-on-close @open="load">
    <div class="settingsLayout">
      <aside class="settingsSidebar">
        <div class="settingsNavTitle"><IconSettings :size="16" /><strong>通用设置</strong></div>
        <span class="settingsNavGroup">模型</span>
        <nav class="settingsNav" aria-label="设置分类">
          <button v-for="item in categories" :key="item.key" type="button" :class="{ active: activeCategory === item.key }" @click="selectCategory(item.key)">
            <component :is="item.icon" :size="17" /><span>{{ item.label }}</span>
          </button>
        </nav>
        <div class="settingsSidebarFoot">XiaoF Video<br /><span>端云协同配置</span></div>
      </aside>

      <main class="settingsContent">
        <header class="settingsTopbar">
          <div class="topbarTitle">
            <button v-if="viewMode === 'edit'" class="backButton" type="button" @click="backToList()"><IconChevronLeft :size="17" />{{ pageTitle }}</button>
            <h2 v-else>{{ pageTitle }}</h2>
            <p>{{ viewMode === "edit" ? editTitle : pageDescription }}</p>
          </div>
          <button class="closeButton" type="button" aria-label="关闭设置" @click="visible = false"><IconX :size="20" /></button>
        </header>

        <section v-if="viewMode === 'list' && activeCategory === 'text'" class="settingsSection">
          <article class="providerCard">
            <div><h3>qwen3b</h3><p>qwen3b</p></div>
            <footer>
              <span>1 个模型</span>
              <div>
                <button type="button" @click="openEditor('text')"><IconEdit :size="14" />编辑</button>
                <button class="dangerText" type="button" @click="showTextModelNotice"><IconTrash :size="14" />删除</button>
              </div>
            </footer>
          </article>
          <button class="addProviderButton" type="button" @click="showTextModelNotice"><IconPlus :size="15" />添加供应商</button>
        </section>

        <section v-else-if="viewMode === 'list' && activeCategory === 'image'" class="settingsSection">
          <button class="addProviderButton" type="button" @click="openEditor('image')"><IconPlus :size="15" />添加供应商</button>
        </section>

        <section v-else-if="viewMode === 'list' && activeCategory === 'media'" class="settingsSection">
          <article class="providerCard">
            <div class="providerHeading"><div><h3>本地 H3 / ComfyUI</h3><p>{{ baseUrl || "http://127.0.0.1:8188" }}</p></div><span class="connectionBadge" :class="healthClass">{{ healthLabel }}</span></div>
            <footer>
              <span>MiniMax H3 · 1 个模型</span>
              <div>
                <button type="button" @click="openEditor('media')"><IconEdit :size="14" />编辑</button>
                <button class="dangerText" type="button" @click="resetMediaSettings"><IconTrash :size="14" />重置</button>
              </div>
            </footer>
          </article>
          <button class="addProviderButton" type="button" @click="openEditor('media')"><IconPlus :size="15" />添加供应商</button>
        </section>

        <section v-else-if="viewMode === 'edit' && activeCategory === 'media'" class="settingsSection editorSection">
          <div class="editorCard">
            <div class="sectionTitle"><div><h3>媒体模型供应商</h3><p>该服务供视频生成节点和项目后台制作队列使用。</p></div><span class="connectionBadge" :class="healthClass">{{ healthLabel }}</span></div>
            <label class="fieldLabel" for="h3-base-url">服务地址</label>
            <div class="urlRow">
              <el-input id="h3-base-url" v-model="baseUrl" size="large" placeholder="http://127.0.0.1:8188" :disabled="busy" @keyup.enter="save"><template #prefix><IconLink :size="17" /></template></el-input>
              <el-button size="large" :loading="testing" :disabled="busy || !baseUrl.trim()" @click="testConnection">测试连接</el-button>
            </div>
            <p class="fieldHint">默认地址：{{ defaultBaseUrl || "http://127.0.0.1:8188" }}。支持本地、自托管及兼容 ComfyUI API 的服务。</p>
            <div v-if="currentHealth" class="healthCard" :class="{ ready: currentHealth.ready, failed: !currentHealth.ready }">
              <div class="healthIcon"><IconCircleCheck v-if="currentHealth.ready" :size="20" /><IconAlertCircle v-else :size="20" /></div>
              <div class="healthText"><strong>{{ currentHealth.ready ? "服务已就绪" : currentHealth.reachable ? "服务可访问，但尚未就绪" : "无法连接服务" }}</strong><span>{{ currentHealth.error || (currentHealth.ready ? currentHealth.model + " · " + currentHealth.baseUrl : "请检查地址、服务进程和 ComfyUI 模型文件") }}</span></div>
            </div>
            <div class="infoGrid"><div><span>供应商类型</span><strong>本地 / 自托管</strong></div><div><span>模型</span><strong>MiniMax H3</strong></div><div><span>调用范围</span><strong>视频节点、后台制作、首帧上传</strong></div></div>
          </div>
        </section>

        <section v-else-if="viewMode === 'edit' && activeCategory === 'text'" class="settingsSection editorSection">
          <div class="editorCard"><div class="sectionTitle"><div><h3>qwen3b</h3><p>文本模型供应商配置</p></div><span class="connectionBadge neutral">本地服务</span></div><div class="readOnlyModel"><span>模型名称</span><strong>qwen3b</strong><span>服务管理</span><p>当前文本规划服务由本机的 Qwen 分镜服务提供，地址和密钥由服务端运行配置管理。</p></div></div>
        </section>

        <section v-else-if="viewMode === 'edit' && activeCategory === 'image'" class="settingsSection editorSection">
          <div class="editorCard"><div class="sectionTitle"><div><h3>图片模型供应商</h3><p>图片生成模型配置</p></div></div><div class="emptySettings compactEmpty"><IconPhoto :size="28" /><h3>图片模型接口尚未接入</h3><p>当前项目还没有图片生成服务配置。此分类先保留独立编辑页面，接入供应商后即可在这里填写地址与密钥。</p></div></div>
        </section>

        <footer class="settingsFooter"><span v-if="saveMessage" class="saveMessage">{{ saveMessage }}</span><el-button v-if="viewMode === 'edit'" @click="backToList()">返回列表</el-button><el-button v-else @click="visible = false">关闭</el-button><el-button v-if="viewMode === 'edit' && activeCategory === 'media'" type="primary" :loading="saving" @click="save">保存设置</el-button></footer>
      </main>
    </div>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { IconAlertCircle, IconChevronLeft, IconCircleCheck, IconEdit, IconLink, IconMessage, IconMovie, IconPhoto, IconPlus, IconSettings, IconTrash, IconX } from "@tabler/icons-vue";
import { getModelSettings, saveModelSettings, testModelConnection, type ModelHealth } from "../workspace/workspaceApi";

type SettingsCategory = "text" | "image" | "media";
const props = withDefaults(defineProps<{ initialCategory?: SettingsCategory }>(), { initialCategory: "text" });
const visible = defineModel<boolean>({ required: true });
const activeCategory = ref<SettingsCategory>("text");
const viewMode = ref<"list" | "edit">("list");
const baseUrl = ref("");
const defaultBaseUrl = ref("");
const configured = ref(false);
const health = ref<ModelHealth>();
const loading = ref(false);
const saving = ref(false);
const testing = ref(false);
const saveMessage = ref("");
const categories = [
  { key: "text" as const, label: "文本模型", icon: IconMessage },
  { key: "image" as const, label: "图片模型", icon: IconPhoto },
  { key: "media" as const, label: "媒体模型", icon: IconMovie },
];
const busy = computed(() => loading.value || saving.value || testing.value);
const pageTitle = computed(() => activeCategory.value === "text" ? "文本模型" : activeCategory.value === "image" ? "图片模型" : "媒体模型");
const pageDescription = computed(() => activeCategory.value === "text"
  ? "管理用于分镜规划和文本处理的模型供应商。"
  : activeCategory.value === "image"
    ? "管理用于图片生成与编辑的模型供应商。"
    : "配置视频生成服务，项目中的节点和后台制作会复用此地址。");
const editTitle = computed(() => activeCategory.value === "text"
  ? "编辑供应商 · qwen3b"
  : activeCategory.value === "image"
    ? "添加图片模型供应商"
    : "编辑供应商 · 本地 H3 / ComfyUI");
const currentHealth = computed(() => health.value?.baseUrl.replace(/\/+$/, "") === baseUrl.value.replace(/\/+$/, "") ? health.value : undefined);
const healthLabel = computed(() => testing.value ? "测试中…" : currentHealth.value?.ready ? "已连接" : currentHealth.value ? "未就绪" : configured.value ? "未测试" : "使用默认");
const healthClass = computed(() => currentHealth.value?.ready ? "ok" : currentHealth.value ? "warning" : "neutral");

async function load() {
  activeCategory.value = props.initialCategory;
  viewMode.value = "list";
  loading.value = true; saveMessage.value = ""; health.value = undefined;
  try { const settings = await getModelSettings(); baseUrl.value = settings.baseUrl; defaultBaseUrl.value = settings.defaultBaseUrl; configured.value = settings.configured; }
  catch (error) { ElMessage.error(error instanceof Error ? error.message : "读取设置失败"); }
  finally { loading.value = false; }
}
async function save() {
  if (activeCategory.value !== "media" || saving.value) return;
  saving.value = true; saveMessage.value = "";
  try { const result = await saveModelSettings(baseUrl.value.trim()); baseUrl.value = result.baseUrl; configured.value = result.configured; saveMessage.value = "设置已保存"; ElMessage.success("模型服务设置已保存"); backToList(true); }
  catch (error) { ElMessage.error(error instanceof Error ? error.message : "保存设置失败"); }
  finally { saving.value = false; }
}
function selectCategory(category: SettingsCategory) {
  activeCategory.value = category;
  viewMode.value = "list";
  saveMessage.value = "";
}
function openEditor(category: SettingsCategory) {
  activeCategory.value = category;
  viewMode.value = "edit";
  saveMessage.value = "";
}
function backToList(keepHealth = false) {
  viewMode.value = "list";
  if (!keepHealth) health.value = undefined;
}
async function resetMediaSettings() {
  try {
    await ElMessageBox.confirm("恢复为默认 H3 服务地址？项目后续任务将使用默认地址。", "重置媒体模型", { confirmButtonText: "恢复默认", cancelButtonText: "取消", type: "warning" });
  } catch {
    return;
  }
  saving.value = true;
  try {
    const result = await saveModelSettings("");
    baseUrl.value = result.baseUrl;
    configured.value = result.configured;
    health.value = undefined;
    ElMessage.success("已恢复默认媒体模型设置");
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "重置设置失败");
  } finally {
    saving.value = false;
  }
}
function showTextModelNotice() {
  ElMessage.info("qwen3b 当前由本地分镜服务提供，网页编辑将在文本模型配置接入后开放");
}
async function testConnection() {
  if (testing.value || !baseUrl.value.trim()) return;
  testing.value = true; health.value = undefined;
  try { health.value = await testModelConnection(baseUrl.value.trim()); if (health.value.ready) ElMessage.success("H3 服务连接成功"); else ElMessage.warning(health.value.error || "服务已连接，但尚未就绪"); }
  catch (error) { ElMessage.error(error instanceof Error ? error.message : "连接测试失败"); }
  finally { testing.value = false; }
}
</script>

<style>
.settingsDialog.el-dialog { --el-dialog-bg-color: #171918; --el-dialog-padding-primary: 0; overflow: hidden; border: 1px solid #303431; border-radius: 12px; background: #171918; box-shadow: 0 24px 80px rgb(0 0 0 / 48%); }
.settingsDialog .el-dialog__header, .settingsDialog .el-dialog__body, .settingsDialog .el-dialog__footer { padding: 0; }
.settingsLayout { display: flex; min-height: min(650px, 82vh); color: #edf1ec; }
.settingsSidebar { display: flex; flex: 0 0 180px; flex-direction: column; padding: 22px 12px 18px; border-right: 1px solid #2c302e; background: #121413; }
.settingsNavTitle { display: flex; align-items: center; gap: 9px; padding: 0 10px 24px; color: #dfe5df; }
.settingsNavTitle svg { color: #aab2ac; }
.settingsNavTitle strong { font-size: 13px; font-weight: 550; }
.settingsNavGroup { padding: 0 10px 7px; color: #69726b; font-size: 10px; }
.settingsNav { display: flex; flex-direction: column; gap: 4px; }.settingsNav button { display: flex; align-items: center; gap: 10px; width: 100%; padding: 10px 11px; border: 0; border-radius: 7px; color: #a4ada6; background: transparent; text-align: left; cursor: pointer; }.settingsNav button:hover { color: #edf1ec; background: #1d211f; }.settingsNav button.active { color: #62b7ff; background: #172738; }.settingsNav button.active svg { color: #62b7ff; }
.settingsSidebarFoot { margin-top: auto; padding: 0 10px; color: #737c75; font-size: 11px; line-height: 1.6; }.settingsSidebarFoot span { color: #4f5951; }
.settingsContent { display: flex; min-width: 0; flex: 1; flex-direction: column; background: #191c1b; }.settingsTopbar { display: flex; align-items: flex-start; justify-content: space-between; padding: 30px 34px 22px; border-bottom: 1px solid #2c302e; }.settingsTopbar h2 { margin: 0; font-size: 20px; font-weight: 650; letter-spacing: .01em; }.settingsTopbar p { margin: 8px 0 0; color: #8f9991; font-size: 12px; }.topbarTitle { min-width: 0; }.backButton { display: inline-flex; align-items: center; gap: 5px; margin: 0 0 5px -5px; padding: 3px 5px; border: 0; border-radius: 4px; background: transparent; color: #62b7ff; font-size: 12px; cursor: pointer; }.backButton:hover { background: #172738; }
.closeButton { display: grid; width: 32px; height: 32px; place-items: center; border: 0; border-radius: 7px; color: #9da59f; background: transparent; cursor: pointer; }.closeButton:hover { color: #fff; background: #2a2f2c; }
.settingsSection { flex: 1; padding: 30px 34px; overflow: auto; }.sectionTitle { display: flex; align-items: flex-start; justify-content: space-between; gap: 20px; }.sectionTitle h3 { margin: 0; font-size: 15px; font-weight: 600; }.sectionTitle p { margin: 7px 0 0; color: #7f8981; font-size: 12px; }
.providerCard { display: flex; min-height: 122px; flex-direction: column; justify-content: space-between; padding: 20px 18px 16px; border: 1px solid #3a403c; border-radius: 10px; background: #202321; }.providerHeading { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; min-width: 0; }.providerHeading > div { min-width: 0; }
.providerCard h3 { margin: 0; color: #eef2ee; font-size: 15px; font-weight: 650; }.providerCard p { margin: 7px 0 0; color: #7f8881; font-size: 11px; }
.providerCard footer { display: flex; align-items: center; justify-content: space-between; gap: 14px; margin-top: 24px; }.providerCard footer > span { color: #8e9790; font-size: 11px; }.providerCard footer > div { display: flex; gap: 16px; }
.providerCard footer button { display: inline-flex; align-items: center; gap: 5px; padding: 0; border: 0; background: transparent; color: #c5ccc6; font-size: 11px; cursor: pointer; }.providerCard footer button:hover { color: #62b7ff; }.providerCard footer button.dangerText { color: #ec7777; }.providerCard footer button.dangerText:hover { color: #ff9797; }
.addProviderButton, .emptyAddButton { display: flex; width: 100%; min-height: 34px; align-items: center; justify-content: center; gap: 6px; margin-top: 20px; border: 1px solid #444a46; border-radius: 6px; background: transparent; color: #d1d7d2; font-size: 11px; cursor: pointer; }.addProviderButton:hover, .emptyAddButton:hover { border-color: #62b7ff; color: #62b7ff; }
.emptyAddButton { width: auto; min-width: 140px; padding: 0 16px; }
.connectionBadge { flex: 0 0 auto; padding: 5px 9px; border: 1px solid #3a423b; border-radius: 999px; color: #a1aaa3; font-size: 11px; }.connectionBadge.ok { border-color: #47652e; color: #c4ff82; background: #25351e; }.connectionBadge.warning { border-color: #66582f; color: #e9cf79; background: #342f1d; }
.modelCard { margin-top: 24px; padding: 20px; border: 1px solid #323834; border-radius: 10px; background: #202422; }.fieldLabel { display: block; margin-bottom: 9px; color: #e4e9e3; font-size: 13px; font-weight: 550; }.urlRow { display: flex; gap: 10px; }.urlRow .el-input { flex: 1; }.settingsDialog .el-input__wrapper { border: 1px solid #3a403c; background: #151817; box-shadow: none; }.settingsDialog .el-input__wrapper.is-focus { border-color: #9aca51; box-shadow: 0 0 0 1px #9aca51; }.settingsDialog .el-input__inner { color: #e8eee8; }.fieldHint { margin: 11px 0 0; color: #7f8981; font-size: 11px; line-height: 1.6; }.fieldHint code { padding: 2px 4px; border-radius: 3px; color: #bdcaaf; background: #171b18; font-family: ui-monospace, SFMono-Regular, Consolas, monospace; }
.editorSection { background: #191c1b; }.editorCard { max-width: 720px; padding: 20px; border: 1px solid #323834; border-radius: 9px; background: #202321; }.editorCard > .fieldLabel { margin-top: 26px; }.editorCard > .sectionTitle { margin-bottom: 5px; }
.readOnlyModel { display: grid; grid-template-columns: 110px minmax(0, 1fr); align-items: baseline; gap: 10px 16px; margin-top: 24px; padding: 15px; border: 1px solid #343a36; border-radius: 7px; background: #191c1a; }.readOnlyModel > span { color: #879188; font-size: 11px; }.readOnlyModel > strong { color: #e0e6e0; font-size: 12px; font-weight: 550; }.readOnlyModel p { grid-column: 1 / -1; margin: 5px 0 0; color: #8c968e; font-size: 11px; line-height: 1.6; }
.compactEmpty { margin: 40px auto 20px; }
.healthCard { display: flex; align-items: center; gap: 12px; margin-top: 14px; padding: 14px 16px; border: 1px solid #554d2f; border-radius: 9px; background: #2a271d; }.healthCard.ready { border-color: #38542a; background: #202d1d; }.healthIcon { display: grid; flex: 0 0 auto; place-items: center; color: #e7c96f; }.healthCard.ready .healthIcon { color: #b8ff45; }.healthText strong, .healthText span { display: block; }.healthText strong { font-size: 12px; }.healthText span { margin-top: 4px; color: #9ba59d; font-size: 11px; overflow-wrap: anywhere; }
.infoGrid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-top: 18px; }.infoGrid > div { padding: 13px 14px; border: 1px solid #2d332f; border-radius: 8px; background: #1c201e; }.infoGrid span, .infoGrid strong { display: block; }.infoGrid span { color: #788179; font-size: 10px; }.infoGrid strong { margin-top: 6px; color: #c8d0c9; font-size: 11px; font-weight: 500; line-height: 1.45; }
.emptySettings { display: grid; max-width: 450px; margin: 60px auto; place-items: center; text-align: center; color: #687169; }.emptySettings h3 { margin: 15px 0 8px; color: #dfe6df; font-size: 15px; }.emptySettings p { margin: 0; color: #818b83; font-size: 12px; line-height: 1.7; }
.settingsFooter { display: flex; align-items: center; justify-content: flex-end; gap: 10px; padding: 16px 34px; border-top: 1px solid #2c302e; }.saveMessage { margin-right: auto; color: #b8ff45; font-size: 11px; }.settingsFooter .el-button { min-width: 82px; }.settingsFooter .el-button--primary { color: #182015; }
@media (max-width: 680px) { .settingsLayout { flex-direction: column; }.settingsSidebar { flex: 0 0 auto; padding: 16px 12px 10px; border-right: 0; border-bottom: 1px solid #2c302e; }.settingsNavTitle { padding: 0 8px 12px; }.settingsNavGroup, .settingsSidebarFoot { display: none; }.settingsNav { flex-direction: row; }.settingsNav button { justify-content: center; }.settingsTopbar, .settingsSection { padding-left: 20px; padding-right: 20px; }.settingsFooter { padding-left: 20px; padding-right: 20px; }.infoGrid { grid-template-columns: 1fr; }.urlRow { flex-direction: column; } }
</style>
