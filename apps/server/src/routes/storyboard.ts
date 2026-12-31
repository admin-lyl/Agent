import {textModelSupportsImages} from '@h3-video/shared/creationAttachments';
import type {Database} from "bun:sqlite";
import express from "express";
import {randomUUID} from "node:crypto";
import {z} from "zod";
import type {ApplicationContext} from "../infrastructure/applicationContext";
import {confirmedStoryboardSchema, storyboardPlanSchema} from "../modules/storyboard/schema";
import {applyStoryboardContinuity, heuristicStoryboard} from "../modules/storyboard/planning";
import {requestH3Storyboard} from "../modules/storyboard/adapters/h3Storyboard";
import {attachmentIdsSchema} from '../modules/assets/creationAttachments';
import {modelError} from "../modules/models/modelStore";
import {
    analysisInstruction,
    executionSource,
    generateStructuredText,
    generatedAnalysisSchema,
    generatedPlanSchema,
    planningInstruction,
    structuredOutputError
} from "../modules/models/modelText";
import {distributeShotDurations, modelDurationFor, parseStoryboardBrief} from "../modules/storyboard/storyboardBrief";

export function installStoryboardRoutes(app: express.Express, database: Database, context: ApplicationContext) {
    const {tracked, modelStore, creationAttachments} = context;
    app.post("/api/storyboard/analyze", tracked(async (req, res, next) => {
        try {
            const input = z.object({
                prompt: z.string().trim().min(1).max(12000),
                attachmentIds: attachmentIdsSchema.optional(),
                useAttachmentImages: z.boolean().optional()
            }).parse(req.body);
            const prepared = creationAttachments.prepare(input.attachmentIds, input.prompt, undefined, input.useAttachmentImages !== false);
            const prompt = prepared.prompt;
            const selected = req.body.textMode !== 'rules' && (req.body.textMode === 'model' || req.body.textModelId) ? modelStore.resolve(req.body.textModelId, 'text') : undefined;
            if (prepared.images.length && !textModelSupportsImages(selected ? {
                ...selected.model,
                routes: [selected.route]
            } : undefined))
                throw modelError('VISION_UNSUPPORTED', '当前文字模型不支持识图，请更换模型或关闭「使用图片参考」');
            const brief = parseStoryboardBrief(prompt);
            let selectedAnalysis: Record<string, any> | undefined;
            let analysisSource: Record<string, unknown> = {textMode: "rules", stage: "analyze"};
            if (selected) {
                const release = modelStore.lockText(selected.provider.id);
                try {
                    analysisSource = executionSource(selected, "analyze");
                    if (selected.route.adapterType === "local-qwen-storyboard") {
                        const planned = await requestH3Storyboard({prompt}, selected.provider.timeoutMs, selected, true);
                        if (!planned)
                            throw modelError("MODEL_NOT_READY", "本地 Qwen 未返回分析结果，请检查服务或更换模型", 502);
                        selectedAnalysis = {
                            detected: {
                                ...brief.settings,
                                title: planned.title,
                                shotCount: planned.shots.length
                            }, storyBible: undefined
                        };
                    } else {
                        const response = await generateStructuredText(selected, analysisInstruction, {
                            prompt,
                            explicitShots: brief.explicitShots
                        }, {images: prepared.images});
                        const validated = generatedAnalysisSchema.safeParse(response);
                        if (!validated.success)
                            throw structuredOutputError("创作分析", validated.error.issues);
                        selectedAnalysis = validated.data;
                    }
                    if (!selectedAnalysis.detected || typeof selectedAnalysis.detected !== "object")
                        throw modelError("STRUCTURED_OUTPUT_INVALID", "模型分析缺少 detected 结构", 502);
                    const detected = {...brief.settings, ...selectedAnalysis.detected};
                    if (brief.explicitShots.length) {
                        detected.shotCount = brief.explicitShots.length;
                        detected.explicitShotDurations = true;
                    }
                    if (/时长|\d+\s*秒/.test(prompt))
                        detected.targetDuration = brief.settings.targetDuration;
                    brief.settings = {...brief.settings, ...confirmedStoryboardSchema.shape.detected.unwrap().parse(detected)};
                } finally {
                    release();
                }
            }
            const advertisement = brief.settings.contentType === "advertisement";
            res.json({
                code: 200,
                data: {
                    executionSource: analysisSource,
                    detected: brief.settings,
                    explicitShots: brief.explicitShots,
                    audioPlan: {
                        bgm: brief.settings.bgm,
                        ambience: brief.settings.ambience,
                        voice: brief.settings.voice || (brief.explicitShots.some((shot) => shot.narration) ? "按分镜旁白和角色台词生成配音" : ""),
                        subtitleStyle: brief.settings.subtitleStyle,
                    },
                    storyBible: selectedAnalysis?.storyBible || {
                        premise: brief.settings.title,
                        characters: advertisement
                            ? "保持产品主体、海报主视觉、LOGO、品牌标识和关键元素造型一致；没有明确人物时不要虚构固定角色"
                            : brief.settings.characters
                                ? brief.settings.characters + "；所有镜头保持人物身份、外貌、发型和服装一致"
                                : "沿用原始创意中的人物设定，所有镜头保持身份、外貌、发型和服装一致",
                        setting: advertisement
                            ? "允许主视觉、局部特写、信息版式和使用场景切换；品牌色、产品比例、材质、光效和设计语言保持一致"
                            : "沿用原始创意中的地点、时间、天气、陈设和光线，所有镜头保持一致",
                        visualRules: [brief.settings.style, brief.settings.paceDetail, brief.settings.ratio, ...brief.settings.visualInstructions,
                            advertisement ? "快切卡点；标题、卖点、价格、LOGO 和 CTA 由后期叠加，画面预留安全区，不直接生成这些文字" : "统一色彩、光线、画幅和镜头语言；画面内不生成字幕和水印",
                        ].filter(Boolean).join("；"),
                    },
                },
                message: brief.explicitShots.length ? "已识别创作要求和分镜时间表" : "已识别创作要求",
            });
        } catch (error) {
            next(error);
        }
    }));
    app.post("/api/storyboard/plan", tracked(async (req, res, next) => {
        try {
            const input = storyboardPlanSchema.parse(req.body);
            const selected = input.textMode !== "rules" && (input.textMode === "model" || input.textModelId) ? modelStore.resolve(input.textModelId, "text") : undefined;
            const prepared = creationAttachments.prepare(input.attachmentIds, input.prompt, undefined, input.useAttachmentImages !== false);
            input.prompt = prepared.prompt;
            if (prepared.images.length && !textModelSupportsImages(selected ? {
                ...selected.model,
                routes: [selected.route]
            } : undefined))
                throw modelError('VISION_UNSUPPORTED', '当前文字模型不支持识图，请更换模型或关闭「使用图片参考」');
            let planned: Awaited<ReturnType<typeof requestH3Storyboard>> = null;
            if (selected) {
                const release = modelStore.lockText(selected.provider.id);
                try {
                    if (selected.route.adapterType === "local-qwen-storyboard")
                        planned = await requestH3Storyboard(input, selected.provider.timeoutMs, selected);
                    else {
                        const response = await generateStructuredText(selected, planningInstruction, {
                            ...input,
                            brief: parseStoryboardBrief(input.prompt, input),
                            confirmedBrief: req.body.confirmedBrief
                        }, {images: prepared.images});
                        const validated = generatedPlanSchema.safeParse(response);
                        if (!validated.success)
                            throw structuredOutputError("分镜", validated.error.issues);
                        const data = validated.data;
                        planned = {
                            title: data.title,
                            source: selected.provider.name,
                            model: selected.model.displayName,
                            duration: input.duration || 15,
                            ratio: input.ratio || "16:9",
                            style: input.style || "电影感",
                            shots: data.shots.map((shot) => ({
                                ...shot,
                                id: randomUUID(),
                                script: shot.script || shot.videoPrompt || shot.prompt || "",
                                videoPrompt: shot.videoPrompt || shot.prompt || shot.script || "",
                                prompt: shot.videoPrompt || shot.prompt || shot.script || "",
                                duration: shot.duration || (input.duration || 15) / data.shots.length,
                                camera: shot.camera || "中景",
                                narration: shot.narration || "",
                                narrationRole: String(shot.narrationRole || ""),
                                overlayText: String(shot.overlayText || ""),
                                audioCue: String(shot.audioCue || ""),
                                transition: String(shot.transition || ""),
                                characters: Array.isArray(shot.characters) ? shot.characters.filter((item): item is string => typeof item === "string") : [],
                                location: String(shot.location || ""),
                                startState: shot.startState || "",
                                action: shot.action || shot.script || "",
                                endState: shot.endState || "",
                                storyBeat: String(shot.storyBeat || shot.script || ""),
                                subtitle: String(shot.subtitle || ""),
                                screenText: String(shot.screenText || ""),
                                continuityFrom: String(shot.continuityFrom || ""),
                                continuityNotes: String(shot.continuityNotes || ""),
                                effectiveVideoPrompt: ""
                            }))
                        };
                    }
                    if (!planned)
                        throw modelError("MODEL_NOT_READY", "所选文本模型未返回分镜结果，请重试或主动更换模型", 502);
                    planned.model = selected.model.displayName;
                    planned.source = selected.provider.name;
                } finally {
                    release();
                }
            } else if (input.textMode !== "rules")
                planned = await requestH3Storyboard(input);
            const brief = parseStoryboardBrief(input.prompt, input);
            const base = planned ?? heuristicStoryboard(input);
            if (input.textMode === "rules")
                base.source = "本地规则规划（用户选择）";
            if (brief.explicitShots.length) {
                const fallbackShots = heuristicStoryboard({...input, shots: brief.explicitShots.length}).shots;
                base.shots = brief.explicitShots.map((authored, index) => {
                    const shot = base.shots[index] || fallbackShots[index]!;
                    const generatedPrompt = shot.videoPrompt || shot.prompt;
                    // 用户写明的时间段属于分镜内容，而不是可由总时长重新分配的权重。
                    // 即使声明总时长与时间表合计不一致，也保留原时间段，让前端提示用户确认。
                    const targetDuration = authored.duration;
                    const camera = shot.camera || ["全景建立环境，缓慢推近", "中景跟随主体动作", "近景捕捉关键细节", "特写收束情绪"][index % 4]!;
                    const qwenKeptAuthoredScene = Boolean(generatedPrompt && generatedPrompt.includes(authored.scene));
                    const startState = qwenKeptAuthoredScene && shot.startState ? shot.startState : (index === 0 ? "故事开始：" + authored.scene : "承接上一镜头结束状态");
                    const endState = qwenKeptAuthoredScene && shot.endState ? shot.endState : authored.scene + "完成，主体、道具、构图和光效保持可供下一镜头承接的状态" + (authored.transition ? `；已建立“${authored.transition}”剪辑交接点` : "");
                    const enrichment = qwenKeptAuthoredScene
                        ? generatedPrompt
                        : [
                            "镜头开始状态：" + startState,
                            "动作细化：" + authored.scene,
                            "镜头结束状态：" + endState,
                            "景别与运镜：" + camera,
                            brief.settings.style + "，" + brief.settings.pace + "，" + brief.settings.ratio,
                        ].filter(Boolean).join("；");
                    const requiredScreenText = authored.screenText ? "。画面内必须准确显示的道具文字：" + authored.screenText.replace(/\n/g, " / ") : "";
                    const overlaySafety = authored.overlayText ? "。为后期叠加文案预留清晰安全区，但不要直接生成这些文字：" + authored.overlayText.replace(/\n/g, " / ") : "";
                    const editPoint = authored.transition ? "。镜头结尾为后期“" + authored.transition + "”提供清晰剪辑点" : "";
                    const enrichedPrompt = "用户明确画面（最高优先级，必须保留，不得替换或改变事件）：" + authored.scene + requiredScreenText + overlaySafety + editPoint + "。AI 补充（仅补充运镜、表演细节与连续性）：" + enrichment + "。除上述必要道具文字外，不生成额外字幕和水印。";
                    return {
                        ...shot,
                        script: authored.scene,
                        videoPrompt: enrichedPrompt,
                        prompt: enrichedPrompt,
                        storyBeat: authored.scene,
                        action: authored.scene,
                        startState,
                        endState,
                        camera,
                        duration: targetDuration,
                        targetDuration,
                        modelDuration: modelDurationFor(targetDuration),
                        durationSource: "user" as const,
                        narration: authored.narration,
                        narrationRole: authored.narrationRole,
                        voiceType: authored.voiceType,
                        startTime: authored.startTime,
                        endTime: authored.endTime,
                        subtitle: authored.subtitle,
                        screenText: authored.screenText,
                        overlayText: authored.overlayText,
                        audioCue: authored.audioCue,
                        transition: authored.transition,
                    };
                });
            } else {
                if (base.shots.length !== (input.shots || base.shots.length)) {
                    if (selected)
                        throw modelError("STRUCTURED_OUTPUT_INVALID", "模型返回的镜头数量与要求不一致，请重新规划", 502);
                    base.shots = heuristicStoryboard(input).shots;
                }
                const distributedDurations = distributeShotDurations(brief.settings.targetDuration, base.shots.length);
                base.shots = base.shots.map((shot, index) => ({
                    ...shot,
                    duration: distributedDurations[index] || shot.duration,
                    targetDuration: distributedDurations[index] || shot.duration,
                    modelDuration: modelDurationFor(distributedDurations[index] || shot.duration),
                    durationSource: "ai" as const,
                }));
            }
            const continuous = applyStoryboardContinuity(base, input.prompt, brief);
            res.json({
                code: 200,
                data: {
                    ...continuous,
                    textMode: selected ? "model" : input.textMode || "rules",
                    textModelId: selected?.model.id,
                    executionSource: selected ? executionSource(selected, "plan") : {
                        textMode: planned ? "model" : "rules",
                        stage: "plan"
                    },
                    title: brief.settings.title || continuous.title,
                    duration: brief.settings.targetDuration,
                    ratio: brief.settings.ratio,
                    style: brief.settings.style,
                    detected: brief.settings,
                    audioPlan: {
                        bgm: brief.settings.bgm,
                        ambience: brief.settings.ambience,
                        voice: brief.settings.voice || (continuous.shots.some((shot) => shot.narration) ? "按分镜旁白和角色台词生成配音" : ""),
                        subtitleStyle: brief.settings.subtitleStyle,
                    },
                },
                message: selected ? selected.model.displayName + " 分镜规划完成" : planned ? "本地 Qwen 分镜规划完成" : "已使用本地规则生成可编辑分镜",
            });
        } catch (error) {
            next(error);
        }
    }));
}
