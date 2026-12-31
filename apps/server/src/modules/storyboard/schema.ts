import { z } from "zod";
import { attachmentIdsSchema } from "../assets/creationAttachments";

export const storyboardPlanSchema = z.object({
    attachmentIds: attachmentIdsSchema.optional(), useAttachmentImages: z.boolean().optional(),
    textMode: z.enum(["model", "rules"]).optional(),
    textModelId: z.string().min(1).optional(),
    draftId: z.string().optional(),
    prompt: z.string().trim().min(1).max(12000),
    duration: z.number().int().min(5).max(120).optional(),
    shots: z.number().int().min(1).max(24).optional(),
    ratio: z.enum(["16:9", "9:16", "1:1", "4:3", "3:4"]).optional(),
    style: z.string().trim().max(80).optional(),
    pace: z.enum(["快节奏", "标准", "舒缓"]).optional(),
});
export const confirmedStoryboardSchema = z.object({
    textMode: z.enum(["model", "rules"]).optional(),
    textModelId: z.string().optional(),
    videoModelId: z.string().optional(),
    videoResolution: z.string().max(30).optional(),
    executionSource: z.record(z.string(), z.unknown()).optional(),
    analysisSource: z.record(z.string(), z.unknown()).optional(),
    id: z.string().min(1),
    title: z.string().min(1),
    source: z.string(),
    model: z.string(),
    duration: z.number().positive(),
    ratio: z.string(),
    style: z.string(),
    detected: z.object({
        title: z.string(),
        targetDuration: z.number().positive(),
        shotCount: z.number().int().positive(),
        ratio: z.string(),
        style: z.string(),
        pace: z.string(),
        characters: z.string(),
        bgm: z.string(),
        ambience: z.string(),
        voice: z.string().optional(),
        subtitleStyle: z.string().optional(),
        paceDetail: z.string().optional(),
        contentType: z.enum(["advertisement", "narrative"]).optional(),
        visualInstructions: z.array(z.string()),
        explicitShotDurations: z.boolean(),
    }).optional(),
    audioPlan: z.object({
        bgm: z.string(),
        ambience: z.string(),
        voice: z.string(),
        subtitleStyle: z.string(),
    }).optional(),
    storyBible: z.object({ premise: z.string(), characters: z.string(), setting: z.string(), visualRules: z.string() }).optional(),
    shots: z.array(z.object({
        id: z.string().min(1),
        title: z.string(),
        script: z.string(),
        videoPrompt: z.string(),
        prompt: z.string(),
        duration: z.number().positive(),
        camera: z.string(),
        narration: z.string(),
        narrationRole: z.string().optional(),
        voiceType: z.enum(["旁白", "台词", ""]).optional(),
        startTime: z.number().nonnegative().optional(),
        endTime: z.number().positive().optional(),
        storyBeat: z.string().optional(),
        characters: z.array(z.string()).optional(),
        location: z.string().optional(),
        startState: z.string().optional(),
        action: z.string().optional(),
        endState: z.string().optional(),
        continuityFrom: z.string().optional(),
        continuityNotes: z.string().optional(),
        effectiveVideoPrompt: z.string().optional(),
        subtitle: z.string().optional(),
        screenText: z.string().optional(),
        overlayText: z.string().optional(),
        audioCue: z.string().optional(),
        transition: z.string().optional(),
        targetDuration: z.number().positive().optional(),
        modelDuration: z.number().positive().max(120).optional(),
        durationSource: z.enum(["user", "ai"]).optional(),
    })).min(1).max(24),
});
export type StoryboardShot = {
    id: string;
    title: string;
    script: string;
    videoPrompt: string;
    prompt: string;
    duration: number;
    camera: string;
    narration: string;
    narrationRole?: string;
    voiceType?: "旁白" | "台词" | "";
    startTime?: number;
    endTime?: number;
    storyBeat?: string;
    characters?: string[];
    location?: string;
    startState?: string;
    action?: string;
    endState?: string;
    continuityFrom?: string;
    continuityNotes?: string;
    effectiveVideoPrompt?: string;
    subtitle?: string;
    screenText?: string;
    overlayText?: string;
    audioCue?: string;
    transition?: string;
    targetDuration?: number;
    modelDuration?: number;
    durationSource?: "user" | "ai";
};
