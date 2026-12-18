import { z } from "zod";
import { generateStructuredText } from "./modelText";
import { modelError, type ModelStore } from "./modelStore";
import { defaultOptimizationOptions, type OptimizationMetadata, type OptimizationOptions, type OptimizationProfile } from '../../../shared/promptOptimization';
import { intentAnalysisSchema, optimizationOptionsSchema, optimizedOutputSchema } from './promptOptimizationSchema';
import { composeOptimizationTemplates, intentInstruction, optimizationRole } from './promptOptimizationTemplates';
import { missingPromptConstraints } from './promptOptimizationConstraints';
import { attachmentIdsSchema, type CreationAttachmentStore } from './creationAttachments';

export const imagePromptSchema = z.object({
  attachmentIds: attachmentIdsSchema.optional(), useAttachmentImages: z.boolean().optional(),
  options: optimizationOptionsSchema.default(defaultOptimizationOptions),
  prompt: z.string().trim().min(1).max(12_000), textModelId: z.string().trim().min(1).max(128),
  ratio: z.string().max(20).default("1:1"), background: z.enum(["auto", "transparent"]).default("auto"),
});
export async function optimizeImagePrompt(store: ModelStore, value: unknown, attachments?: CreationAttachmentStore) {
  const input = imagePromptSchema.parse(value);
  return optimizePrompt(store, input, 'image', attachments);
}

const videoPromptSchema = z.object({
  attachmentIds: attachmentIdsSchema.optional(), useAttachmentImages: z.boolean().optional(),
  options: optimizationOptionsSchema.default(defaultOptimizationOptions),
  prompt: z.string().trim().min(1).max(100_000), textModelId: z.string().trim().min(1).max(128),
});
export async function optimizeVideoPrompt(store: ModelStore, value: unknown, attachments?: CreationAttachmentStore) {
  const input = videoPromptSchema.parse(value);
  return optimizePrompt(store, input, 'video', attachments);
}

function rejectConflicts(conflicts: string[]) {
  if (conflicts.length) throw modelError('PROMPT_OPTIMIZATION_CONFLICT', '优化设置与原文有冲突：' + conflicts.join('；') + '。请调整原文或优化设置后重试', 409);
}
async function optimizePrompt(store: ModelStore, input: { prompt: string; textModelId: string; options: OptimizationOptions; attachmentIds?: string[]; useAttachmentImages?: boolean }, mode: 'image' | 'video', attachments?: CreationAttachmentStore) {
  if (input.attachmentIds?.length && !attachments) throw modelError('ATTACHMENT_UNAVAILABLE', '附件服务不可用');
  const prepared = attachments?.prepare(input.attachmentIds, input.prompt, mode === 'image' ? 12_000 : 100_000, input.useAttachmentImages !== false);
  const modelInput = { ...input, prompt: prepared?.prompt ?? input.prompt };
  const images = prepared?.images;
  const model = store.resolve(input.textModelId, "text");
  if (!["openai-chat", "anthropic-messages"].includes(model.route.adapterType)) throw modelError("PROMPT_OPTIMIZATION_UNSUPPORTED", "所选模型仅支持专用分镜接口，请选择支持文本优化的大模型");
  const unlock = store.lockText(model.provider.id);
  try {
    const { options } = input;
    const automatic = options.purpose === 'auto' || !options.subjects.length || options.style === 'auto';
    let analysis: z.infer<typeof intentAnalysisSchema> | undefined;
    if (automatic) {
      const result = await generateStructuredText(model, intentInstruction, { ...modelInput, mode }, { role: optimizationRole, images });
      const parsed = intentAnalysisSchema.safeParse(result);
      if (!parsed.success) throw modelError('STRUCTURED_OUTPUT_INVALID', '模型未返回有效的创作意图，请重试或调整优化设置', 502);
      analysis = parsed.data;
      rejectConflicts(analysis.conflicts);
      // Inferred requirements must never masquerade as user instructions.
      analysis.constraints = analysis.constraints.filter(value => input.prompt.includes(value));
    }
    const profile: OptimizationProfile = {
      purpose: options.purpose === 'auto' ? analysis!.purpose : options.purpose,
      subjects: options.subjects.length ? options.subjects : analysis!.subjects,
      style: options.style === 'auto' ? analysis!.style : options.style,
    };
    const { instruction, templates } = composeOptimizationTemplates(mode, profile, options.intensity);
    const result = await generateStructuredText(model, instruction, { ...modelInput, mode, profile, ...(analysis ? { analysis } : {}) }, { role: optimizationRole, images });
    const parsed = optimizedOutputSchema.safeParse(result);
    if (!parsed.success) throw modelError('STRUCTURED_OUTPUT_INVALID', '模型未返回有效的优化描述和修改摘要，请重试', 502);
    rejectConflicts(parsed.data.conflicts);
    if (!parsed.data.prompt || !parsed.data.summary.length) throw modelError('STRUCTURED_OUTPUT_INVALID', '模型未返回有效的优化描述和修改摘要，请重试', 502);
    const missing = missingPromptConstraints(input.prompt, parsed.data.prompt);
    if (missing.length) throw modelError('PROMPT_CONSTRAINT_LOST', '优化结果未保留原文要求：' + missing.join('、') + '。原文已保留，请重试', 502);
    const optimization: OptimizationMetadata = {
      profile, source: !automatic ? 'manual' : options.purpose === 'auto' && !options.subjects.length && options.style === 'auto' ? 'auto' : 'mixed',
      summary: parsed.data.summary, constraints: analysis?.constraints || [], templates,
    };
    return { prompt: parsed.data.prompt, modelId: model.model.id, modelName: model.model.displayName, optimization };
  } finally { unlock(); }
}
