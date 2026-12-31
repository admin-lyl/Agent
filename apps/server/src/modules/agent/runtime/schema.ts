import {z} from 'zod';

const id = z.string().trim().min(1).max(128), refs = z.array(id).max(16).default([]);
const resolution = z.enum(['model-default', '240p', '480p', '720p', '768p', '1080p', '1440p', '2160p']).optional();
const reviewSchema = z.object({
    status: z.enum(['pending', 'approved', 'changes_requested']),
    notes: z.string().max(2000).optional(),
    taskId: id.optional()
});
const reviewHistorySchema = z.array(reviewSchema.extend({
    kind: z.enum(['asset', 'image', 'video']),
    createdAt: z.number()
})).max(256).optional();
const assetSchema = z.object({
    id,
    kind: z.enum(['character', 'look', 'view', 'scene', 'prop', 'product']),
    title: z.string().min(1).max(200),
    prompt: z.string().max(8000),
    modelId: id.optional(),
    parentId: id.optional(),
    adoptedReferenceId: id.optional(),
    referenceIds: refs,
    imageResolution: resolution,
    imageRatio: z.enum(['1:1', '16:9', '9:16', '3:2', '2:3', '4:3', '3:4']).optional(),
    locked: z.boolean().default(false),
    storyPhase: z.string().max(200).optional(),
    clothing: z.string().max(2000).optional(),
    hairMakeup: z.string().max(2000).optional(),
    accessories: z.string().max(1000).optional(),
    designRationale: z.string().max(2000).optional(),
    viewAngle: z.enum(['front', 'side', 'back', 'face', 'detail', 'triptych', 'other']).optional(),
    review: reviewSchema.optional(),
    reviewHistory: reviewHistorySchema
});
const shotSchema = z.object({
    id,
    title: z.string().max(200),
    scene: z.string().max(128).default('镜头'),
    script: z.string().max(8000),
    prompt: z.string().max(10000),
    imagePrompt: z.string().max(10000).optional(),
    videoPrompt: z.string().max(10000).optional(),
    imageModelId: id.optional(),
    videoModelId: id.optional(),
    imageRatio: z.enum(['1:1', '16:9', '9:16', '3:2', '2:3', '4:3', '3:4']).optional(),
    videoRatio: z.enum(['16:9', '9:16', '1:1', '4:3', '3:4']).optional(),
    framing: z.object({
        fitMode: z.enum(['cover', 'contain']),
        cropX: z.number().min(0).max(1).optional(),
        cropY: z.number().min(0).max(1).optional()
    }).optional(),
    duration: z.number().positive().max(120),
    camera: z.string().max(1000).default(''),
    narration: z.string().max(2000).default(''),
    subtitle: z.string().max(2000).default(''),
    assetIds: refs,
    referenceIds: refs,
    imageResolution: resolution,
    videoResolution: resolution,
    locked: z.boolean().default(false),
    characterLooks: z.array(z.object({
        characterId: id,
        lookId: id,
        viewIds: z.array(id).max(8).optional()
    })).max(16).optional(),
    imageReview: reviewSchema.optional(),
    review: reviewSchema.optional(),
    reviewHistory: reviewHistorySchema
});
export const agentArtifactsSchema = z.object({
    title: z.string().max(200),
    script: z.string().max(24000),
    characters: z.string().max(6000).default(''),
    setting: z.string().max(4000).default(''),
    style: z.string().max(2000).default(''),
    assets: z.array(assetSchema).max(40).default([]),
    shots: z.array(shotSchema).max(24),
    output: z.object({
        width: z.number().int().min(128).max(4096).multipleOf(2),
        height: z.number().int().min(128).max(4096).multipleOf(2),
        fps: z.number().int().min(12).max(60)
    }).default({width: 1280, height: 720, fps: 24})
});
export const agentGoalSchema = z.enum(['plan', 'images', 'video', 'film']);
export const agentStageSchema = z.enum(['planning', 'assets', 'images', 'video', 'film']);
const operation = {
    operationId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/).describe('仅使用 1–128 位英文字母、数字、下划线或连字符；例如 plan_1，不含空格、中文或标点'),
    revision: z.number().int().nonnegative()
};
export const projectWriteSchema = z.object({
    ...operation,
    goal: agentGoalSchema,
    artifacts: agentArtifactsSchema
}).strict();
export const mediaGenerateSchema = z.object({
    ...operation,
    kind: z.enum(['asset', 'image', 'video']),
    targetIds: z.array(id).min(1).max(40)
}).strict();
export const productionMergeSchema = z.object(operation).strict();
export const stageDeliverSchema = z.object({
    ...operation,
    stage: agentStageSchema,
    summary: z.string().trim().min(1).max(2000)
}).strict();
export const canvasProposeSchema = z.object({
    ...operation, summary: z.string().trim().min(1).max(2000),
    patches: z.array(z.object({
        nodeId: id, changes: z.object(Object.fromEntries(
            ['label', 'text', 'script', 'prompt', 'camera', 'transition', 'storyBeat', 'action', 'endState'].map(key => [key, z.string().max(12000).optional()])
        )).extend({
            assetIds: z.array(id).max(40).optional(),
            characterLooks: z.array(z.object({
                characterId: id,
                lookId: id,
                viewIds: z.array(id).max(8).optional()
            })).max(16).optional(),
        }).strict().refine(value => Object.keys(value).length > 0, '请提供修改字段')
    }).strict()).min(1).max(48)
}).strict();
