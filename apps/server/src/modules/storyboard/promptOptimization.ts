import {z} from "zod";
import {generateStructuredText} from "../models/modelText";
import {modelError, type ModelStore} from "../models/modelStore";
import {
    defaultOptimizationOptions,
    type OptimizationMetadata,
    type OptimizationOptions,
    type OptimizationProfile,
    type OptimizationSubject
} from '@h3-video/shared/promptOptimization';
import {intentAnalysisSchema, optimizationOptionsSchema, optimizedOutputSchema} from './promptOptimizationSchema';
import {composeOptimizationTemplates, intentInstruction, optimizationRole} from './promptOptimizationTemplates';
import {missingPromptConstraints} from './promptOptimizationConstraints';
import {attachmentIdsSchema, type CreationAttachmentStore} from '../assets/creationAttachments';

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

function inferredSubjects(subjects: OptimizationSubject[], prompt: string): OptimizationSubject[] {
    if (subjects.length !== 1 || subjects[0] !== 'other') return subjects;
    // A clear person count is stronger evidence than the model's generic fallback.
    for (const match of prompt.matchAll(/(?:\d+|[一二两三四五六七八九十百]+)\s*(?:个|位|名)?\s*人(?:物)?(?!偶|工)/g)) {
        const preceding = prompt.slice(Math.max(0, match.index - 5), match.index);
        if (!/(?:没有|不要|禁止|不出现|不包括|不是|无)\s*$/.test(preceding)) return ['person'];
    }
    return subjects;
}

async function optimizePrompt(store: ModelStore, input: {
    prompt: string;
    textModelId: string;
    options: OptimizationOptions;
    attachmentIds?: string[];
    useAttachmentImages?: boolean
}, mode: 'image' | 'video', attachments?: CreationAttachmentStore) {
    if (input.attachmentIds?.length && !attachments) throw modelError('ATTACHMENT_UNAVAILABLE', '附件服务不可用');
    const prepared = attachments?.prepare(input.attachmentIds, input.prompt, undefined, input.useAttachmentImages !== false);
    const modelInput = {...input, prompt: prepared?.prompt ?? input.prompt};
    const images = prepared?.images;
    const model = store.resolve(input.textModelId, "text");
    if (!["openai-chat", "anthropic-messages"].includes(model.route.adapterType)) throw modelError("PROMPT_OPTIMIZATION_UNSUPPORTED", "所选模型仅支持专用分镜接口，请选择支持文本优化的大模型");
    const unlock = store.lockText(model.provider.id);
    try {
        const {options} = input;
        const automatic = options.purpose === 'auto' || !options.subjects.length || options.style === 'auto';
        const hasManualClassification = options.purpose !== 'auto' || options.subjects.length > 0 || options.style !== 'auto';
        let analysis: z.infer<typeof intentAnalysisSchema> | undefined;
        if (automatic) {
            const result = await generateStructuredText(model, intentInstruction, {
                ...modelInput,
                mode
            }, {role: optimizationRole, images});
            const parsed = intentAnalysisSchema.safeParse(result);
            if (!parsed.success) throw modelError('STRUCTURED_OUTPUT_INVALID', '模型未返回有效的创作意图，请重试或调整优化设置', 502);
            analysis = parsed.data;
            if (hasManualClassification) rejectConflicts(analysis.conflicts);
            analysis.conflicts = [];
            if (!options.subjects.length) analysis.subjects = inferredSubjects(analysis.subjects, input.prompt);
            // Inferred requirements must never masquerade as user instructions.
            analysis.constraints = analysis.constraints.filter(value => input.prompt.includes(value));
        }
        const profile: OptimizationProfile = {
            purpose: options.purpose === 'auto' ? analysis!.purpose : options.purpose,
            subjects: options.subjects.length ? options.subjects : analysis!.subjects,
            style: options.style === 'auto' ? analysis!.style : options.style,
        };
        const {instruction, templates} = composeOptimizationTemplates(mode, profile, options.intensity);
        const rewriteInput = {...modelInput, mode, profile, ...(analysis ? {analysis} : {})};
        let result = await generateStructuredText(model, instruction, rewriteInput, {role: optimizationRole, images});
        let parsed = optimizedOutputSchema.safeParse(result);
        if (!hasManualClassification && parsed.success && parsed.data.conflicts.length) {
            // An inferred profile is never a user setting. Retry once if the model treats it as one.
            result = await generateStructuredText(model, instruction + '\n上一次回复把自动识别分类当成手动设置。只有 options 中非 auto 的用途、非空的 subjects 和非 auto 的风格是手动选择；profile、analysis 中的自动分类不能产生冲突。请仅核对实际手动选择，按原文重新改写。', rewriteInput, {
                role: optimizationRole,
                images
            });
            parsed = optimizedOutputSchema.safeParse(result);
        }
        if (!parsed.success) throw modelError('STRUCTURED_OUTPUT_INVALID', '模型未返回有效的优化描述和修改摘要，请重试', 502);
        if (hasManualClassification) rejectConflicts(parsed.data.conflicts);
        else if (parsed.data.conflicts.length) throw modelError('STRUCTURED_OUTPUT_INVALID', '模型仍将自动识别结果误判为手动设置冲突，请重试', 502);
        if (!parsed.data.prompt || !parsed.data.summary.length) throw modelError('STRUCTURED_OUTPUT_INVALID', '模型未返回有效的优化描述和修改摘要，请重试', 502);
        const missing = missingPromptConstraints(input.prompt, parsed.data.prompt);
        if (missing.length) throw modelError('PROMPT_CONSTRAINT_LOST', '优化结果未保留原文要求：' + missing.join('、') + '。原文已保留，请重试', 502);
        const optimization: OptimizationMetadata = {
            profile,
            source: !automatic ? 'manual' : options.purpose === 'auto' && !options.subjects.length && options.style === 'auto' ? 'auto' : 'mixed',
            summary: parsed.data.summary,
            constraints: analysis?.constraints || [],
            templates,
        };
        return {prompt: parsed.data.prompt, modelId: model.model.id, modelName: model.model.displayName, optimization};
    } finally {
        unlock();
    }
}
