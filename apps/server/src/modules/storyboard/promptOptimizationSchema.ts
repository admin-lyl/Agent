import {z} from 'zod';
import {
    optimizationPurposes,
    optimizationSubjects,
    optimizationStyles,
    optimizationIntensities
} from '@h3-video/shared/promptOptimization';

const subjects = z.array(z.enum(optimizationSubjects)).min(1).max(3).refine(items => new Set(items).size === items.length, '主体不能重复');
export const optimizationOptionsSchema = z.object({
    purpose: z.enum(['auto', ...optimizationPurposes]).default('auto'),
    subjects: subjects.or(z.tuple([])).default([]),
    style: z.enum(['auto', ...optimizationStyles]).default('auto'),
    intensity: z.enum(optimizationIntensities).default('balanced'),
});
export const optimizationProfileSchema = z.object({
    purpose: z.enum(optimizationPurposes),
    subjects,
    style: z.enum(optimizationStyles)
});
const shortText = z.string().trim().min(1).max(500);
export const optimizationMetadataSchema = z.object({
    profile: optimizationProfileSchema,
    source: z.enum(['auto', 'manual', 'mixed']),
    summary: z.array(shortText).min(1).max(8),
    constraints: z.array(shortText).max(24),
    templates: z.array(z.object({id: z.string().max(100), version: z.number().int().positive()})).max(12),
});
export const intentAnalysisSchema = optimizationProfileSchema.extend({
    constraints: z.array(shortText).max(24),
    missingDetails: z.array(shortText).max(8),
    completeness: z.enum(['brief', 'detailed']),
    conflicts: z.array(shortText).max(8),
});
export const optimizedOutputSchema = z.object({
    // Empty is allowed only for a conflict response, checked before returning a suggestion.
    prompt: z.string().trim().max(12_000),
    summary: z.array(shortText).max(8),
    conflicts: z.array(shortText).max(8),
});
