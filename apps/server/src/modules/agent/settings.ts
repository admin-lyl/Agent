import {z} from 'zod';
import {defaultAgentSettings} from '@h3-video/shared/agentProject';
const defaults = defaultAgentSettings();

export const agentSettingsSchema = z.object({
    text: z.string().max(128).default(''),
    image: z.string().max(128).default(''),
    video: z.string().max(128).default(''),
    imageUnderstanding: z.enum(['auto', 'required', 'off']).default('auto'),
    textTimeoutSeconds: z.number().int().min(1).max(1200).default(300),
    ratio: z.enum(['16:9', '9:16', '1:1', '4:3', '3:4']).default('16:9'),
    imageRatio: z.enum(['16:9', '9:16', '1:1', '3:2', '2:3', '4:3', '3:4']).default('16:9'),
    imageResolution: z.enum(['model-default', '240p', '480p', '720p', '1080p', '1440p', '2160p']).default('model-default'),
    videoResolution: z.enum(['model-default', '240p', '480p', '720p', '768p', '1080p', '1440p', '2160p']).default('model-default'),
    videoFit: z.enum(['cover', 'contain']).default('cover'),
    useImages: z.boolean().default(true),
    mode: z.enum(['auto', 'staged']).default('auto'),
    executionMode: z.enum(['plan', 'staged', 'auto']).default('plan'),
    maxTasks: z.number().int().min(1).max(120).default(48),
    targetDuration: z.number().min(0).max(600).default(0),
    durationMode: z.enum(['approximate', 'strict']).default('approximate'),
    durationMin: z.number().min(0).max(600).default(0),
    durationMax: z.number().min(0).max(600).default(0)
}).refine(value => (!value.durationMin && !value.durationMax) || !!value.targetDuration && value.durationMin > 0 && value.durationMin <= value.targetDuration && value.targetDuration <= value.durationMax,
    '时长范围需同时填写，且包含目标时长');

export const normalizeAgentSettings = (value: unknown) => agentSettingsSchema.parse({...defaults, ...value as object});
