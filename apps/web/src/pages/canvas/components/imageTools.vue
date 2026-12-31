<template>
  <el-dialog :model-value="true" title="编辑图片" width="760px" append-to-body :z-index="2700"
             :close-on-click-modal="!busy" :close-on-press-escape="!busy" :show-close="!busy"
             @close="!busy && emit('close')">
    <div class="imageEditor">
      <nav aria-label="图片编辑方式">
        <button v-for="item in modes" :key="item.id" type="button" :class="{ active: mode === item.id }"
                :disabled="busy" @click="mode = item.id">{{ item.label }}
        </button>
      </nav>
      <p>{{ instructions[mode] }}</p>
      <div class="editPreview">
        <canvas ref="preview" aria-label="图片编辑区域" @pointerdown.prevent="start" @pointermove.prevent="move"
                @pointerup="finish" @pointercancel="finish"/>
      </div>
      <div v-if="mode === 'inpaint'" class="editRow"><label>画笔大小 <input v-model.number="brush" type="range" min="1"
                                                                            max="20" aria-label="画笔大小"/></label>
        <el-button size="small" @click="render">清除选区</el-button>
      </div>
      <label v-if="mode === 'expand'">四周扩展 {{ padding }}%<input v-model.number="padding" type="range" min="10"
                                                                    max="50" step="5" aria-label="扩图范围"
                                                                    @input="render"/></label>
      <label v-if="mode === 'angle'">视角<select v-model="angle" aria-label="生成视角">
        <option v-for="value in angles" :key="value">{{ value }}</option>
      </select></label>
      <label v-if="mode === 'lighting'">光线<select v-model="lighting" aria-label="打光方式">
        <option v-for="value in lights" :key="value">{{ value }}</option>
      </select></label>
      <label v-if="mode === 'variation'">变体数量<select v-model.number="variationCount" aria-label="变体数量" :disabled="busy">
        <option v-for="value in variationCounts" :key="value" :value="value">{{ value }} 张</option>
      </select></label>
      <template v-if="mode !== 'crop'">
        <label>编辑要求<textarea v-model="prompt" aria-label="图片编辑要求" placeholder="描述你希望发生的变化…"
                                 :disabled="busy"/></label>
        <label>图片模型<select v-model="modelId" aria-label="图片编辑模型" :disabled="busy">
          <option value="" disabled>选择支持图片输入的模型</option>
          <option v-for="item in availableModels" :key="item.id" :value="item.id">{{ item.providerName }} ·
            {{ item.displayName }}
          </option>
        </select></label>
        <p v-if="!availableModels.length" role="alert">
          {{ masked ? '局部重绘与扩图需要配置 GPT 图片模型。' : '请先配置支持参考图的图片模型。' }}
          <button type="button" @click="openModelSetup('image')">配置模型</button>
        </p>
      </template>
      <p v-if="error" role="alert" class="editError">{{ error }}</p>
    </div>
    <template #footer>
      <el-button :disabled="busy" @click="emit('close')">取消</el-button>
      <el-button type="primary" :loading="busy" :disabled="!ready || mode !== 'crop' && !modelId" @click="apply">
        {{ mode === 'crop' ? '保存为新图片' : mode === 'variation' ? '生成变体节点' : '创建编辑节点' }}
      </el-button>
    </template>
  </el-dialog>
</template>
<script setup lang="ts">
import {computed, nextTick, onMounted, ref, watch} from 'vue';
import {uploadMedia} from '../../../api/canvas';
import {listModels, type ModelRecord} from '../../../api/workspace';
import {referenceLimit} from '@h3-video/shared/canvasInputs';
import {defaultImageParams, imageCapability} from '@h3-video/shared/imageGeneration';
import {openModelSetup} from '../../../lib/modelSetup';

export type ImageEditResult = {
  sourceId: string;
  sourceUrl: string;
  label: string;
  url?: string;
  prompt?: string;
  modelId?: string;
  params?: Record<string, string | number>;
  maskUrl?: string;
  mode?: 'inpaint' | 'expand'
};
const props = defineProps<{ sourceId: string; sourceUrl: string; initialMode?: 'crop' | 'inpaint' | 'expand' | 'angle' | 'lighting' | 'variation' }>();
const emit = defineEmits<{ close: []; apply: [result: ImageEditResult] }>();
const modes = [{id: 'crop', label: '裁剪'}, {id: 'inpaint', label: '局部重绘'}, {
  id: 'expand',
  label: '扩图'
}, {id: 'angle', label: '多角度'}, {id: 'lighting', label: '打光'}, {id: 'variation', label: '图片变体'}] as const;
const mode = ref<(typeof modes)[number]['id']>(props.initialMode || 'crop');
const instructions = {
  crop: '拖动框选保留区域，另存为画布中的新图片。',
  inpaint: '涂抹需要修改的区域，然后描述修改要求。',
  expand: '选择向四周扩展的范围，模型将补全透明区域。',
  angle: '以当前图片为参考，生成指定视角的新图片。',
  lighting: '保持主体和构图，调整画面光线。',
  variation: '以当前图片为参考，保持主体和风格生成新的变体图片。'
};
const angles = ['正面', '左侧三分之二视角', '右侧三分之二视角', '背面', '俯视', '仰视'];
const lights = ['柔和自然光', '左侧主光', '右侧主光', '轮廓逆光', '暖色夕阳', '冷色月光'];
const angle = ref(angles[1]), lighting = ref(lights[0]), prompt = ref(''), brush = ref(5), padding = ref(25), variationCount = ref(1);
const preview = ref<HTMLCanvasElement>(), ready = ref(false), busy = ref(false), error = ref('');
const models = ref<ModelRecord[]>([]), modelId = ref('');
const masked = computed(() => mode.value === 'inpaint' || mode.value === 'expand');
const availableModels = computed(() => models.value.filter(model => model.routes.some(route => route.taskType === 'image' && route.enabled && (masked.value ? route.adapterType === 'openai-images' && /^gpt-image/i.test(model.modelKey) : referenceLimit(route.adapterType, model.modelKey, 'image') > 0))));
const variationCounts = computed(() => {
  const counts = imageCapability(models.value.find(model => model.id === modelId.value)).counts;
  return counts.length ? counts : [1];
});
watch(variationCounts, counts => {
  if (!counts.includes(variationCount.value)) variationCount.value = counts[0] || 1;
});
watch(availableModels, items => {
  if (!items.some(item => item.id === modelId.value)) modelId.value = items[0]?.id || '';
});
watch(mode, () => {
  error.value = '';
  void nextTick(render);
});
const image = new Image(), mask = document.createElement('canvas');
let crop = {x: 0, y: 0, width: 0, height: 0}, origin: { x: number; y: number } | undefined, painted = false;
onMounted(async () => {
  try {
    image.src = props.sourceUrl;
    await image.decode();
    if (image.naturalWidth * image.naturalHeight > 16_777_216) throw Error('请先将图片缩小至 1600 万像素以内再编辑');
    ready.value = true;
    render();
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : '无法打开图片';
  }
  try {
    models.value = await listModels('image', true);
  } catch {
    error.value = '无法读取图片模型，请检查服务连接';
  }
});

function render() {
  if (!ready.value || !preview.value) return;
  const extraX = mode.value === 'expand' ? Math.round(image.naturalWidth * padding.value / 100) : 0;
  const extraY = mode.value === 'expand' ? Math.round(image.naturalHeight * padding.value / 100) : 0;
  const canvas = preview.value;
  canvas.width = image.naturalWidth + 2 * extraX;
  canvas.height = image.naturalHeight + 2 * extraY;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(image, extraX, extraY);
  mask.width = canvas.width;
  mask.height = canvas.height;
  const m = mask.getContext('2d')!;
  m.fillStyle = '#fff';
  m.fillRect(extraX, extraY, image.naturalWidth, image.naturalHeight);
  painted = false;
  origin = undefined;
  crop = {x: 0, y: 0, width: image.naturalWidth, height: image.naturalHeight};
}

function point(event: PointerEvent) {
  const c = preview.value!, r = c.getBoundingClientRect();
  return {
    x: Math.max(0, Math.min(c.width, (event.clientX - r.left) * c.width / r.width)),
    y: Math.max(0, Math.min(c.height, (event.clientY - r.top) * c.height / r.height))
  };
}

function start(event: PointerEvent) {
  if (busy.value || !ready.value || !['crop', 'inpaint'].includes(mode.value) || event.button !== 0) return;
  preview.value!.setPointerCapture(event.pointerId);
  origin = point(event);
  if (mode.value === 'inpaint') paint(origin, origin);
}

function paint(from: { x: number; y: number }, to: { x: number; y: number }) {
  for (const [canvas, erase] of [[mask, true], [preview.value!, false]] as const) {
    const c = canvas.getContext('2d')!;
    c.save();
    c.globalCompositeOperation = erase ? 'destination-out' : 'source-over';
    c.strokeStyle = erase ? '#000' : '#f2f2f299';
    c.fillStyle = c.strokeStyle;
    c.lineWidth = Math.max(1, image.naturalWidth * brush.value / 100);
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(from.x, from.y);
    c.lineTo(to.x, to.y);
    c.stroke();
    c.beginPath();
    c.arc(to.x, to.y, c.lineWidth / 2, 0, Math.PI * 2);
    c.fill();
    c.restore();
  }
  painted = true;
}

function move(event: PointerEvent) {
  if (!origin || busy.value) return;
  const end = point(event), c = preview.value!.getContext('2d')!;
  if (mode.value === 'inpaint') {
    paint(origin, end);
    origin = end;
    return;
  }
  crop = {
    x: Math.min(origin.x, end.x),
    y: Math.min(origin.y, end.y),
    width: Math.abs(end.x - origin.x),
    height: Math.abs(end.y - origin.y)
  };
  c.clearRect(0, 0, preview.value!.width, preview.value!.height);
  c.drawImage(image, 0, 0);
  c.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--h3-accent').trim() || '#f2f2f2';
  c.lineWidth = Math.max(2, image.naturalWidth / 200);
  c.strokeRect(crop.x, crop.y, crop.width, crop.height);
}

function finish() {
  origin = undefined;
}

async function upload(canvas: HTMLCanvasElement, name: string) {
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(Error('图片编码失败')), 'image/png'));
  return (await uploadMedia(new File([blob], name, {type: 'image/png'}))).url;
}

async function apply() {
  busy.value = true;
  error.value = '';
  try {
    const label = modes.find(item => item.id === mode.value)!.label;
    const result: ImageEditResult = {sourceId: props.sourceId, sourceUrl: props.sourceUrl, label};
    if (mode.value === 'crop') {
      if (crop.width < 1 || crop.height < 1) throw Error('请拖动选择有效的裁剪区域');
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(crop.width);
      canvas.height = Math.round(crop.height);
      canvas.getContext('2d')!.drawImage(image, crop.x, crop.y, crop.width, crop.height, 0, 0, canvas.width, canvas.height);
      result.url = await upload(canvas, 'crop.png');
    } else {
      if (!availableModels.value.some(model => model.id === modelId.value)) throw Error('请选择支持当前编辑方式的图片模型');
      if (mode.value === 'inpaint' && (!painted || !prompt.value.trim())) throw Error('请涂抹修改区域并填写编辑要求');
      result.modelId = modelId.value;
      result.params = {...defaultImageParams(imageCapability(models.value.find(model => model.id === modelId.value)))};
      if (mode.value === 'variation') result.params.count = variationCounts.value.includes(variationCount.value) ? variationCount.value : 1;
      const instruction = mode.value === 'variation' ? '保持参考图的主体身份与整体风格，生成与当前画面不同但风格一致的变体。' : mode.value === 'angle' ? `保持参考图的主体身份、服装与细节，生成${angle.value}的画面。` : mode.value === 'lighting' ? `保持参考图的主体身份与构图，将光线调整为${lighting.value}。` : mode.value === 'expand' ? '保持原图区域，向四周自然延展画面，补全透明区域，延续原图风格、透视和光线。' : '仅修改蒙版透明区域，保持其余区域的主体和细节。';
      result.prompt = instruction + '\n' + prompt.value.trim();
      if (masked.value) {
        result.mode = mode.value as 'inpaint' | 'expand';
        if (mode.value === 'expand') result.url = await upload(preview.value!, 'expanded-source.png');
        result.maskUrl = await upload(mask, 'edit-mask.png');
      }
    }
    emit('apply', result);
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : '图片编辑失败';
  } finally {
    busy.value = false;
  }
}
</script>
<style scoped>
.imageEditor {
  display: flex;
  flex-direction: column;
  gap: 12px
}

.imageEditor nav {
  display: flex;
  gap: 8px;
  flex-wrap: wrap
}

.imageEditor button {
  border: 1px solid var(--el-border-color);
  border-radius: 7px;
  background: var(--el-fill-color);
  color: var(--el-text-color-primary);
  padding: 6px 12px;
  cursor: pointer
}

.imageEditor button.active {
  border-color: var(--el-color-primary);
  color: var(--el-color-primary)
}

.imageEditor p {
  margin: 0;
  font-size: 12px
}

.editPreview {
  height: 320px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: repeating-conic-gradient(#7772 0% 25%, transparent 0% 50%) 0 0/20px 20px;
  overflow: hidden
}

.editPreview canvas {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  touch-action: none;
  cursor: crosshair
}

.imageEditor label {
  display: flex;
  gap: 10px;
  align-items: center;
  font-size: 12px
}

.imageEditor textarea, .imageEditor select {
  flex: 1;
  min-width: 0;
  padding: 8px;
  border: 1px solid var(--el-border-color);
  border-radius: 6px;
  background: var(--el-bg-color);
  color: var(--el-text-color-primary);
  font: inherit
}

.imageEditor textarea {
  min-height: 54px;
  resize: vertical
}

.editRow {
  display: flex;
  gap: 16px;
  align-items: center
}

.editError {
  color: var(--el-color-danger)
}
</style>
