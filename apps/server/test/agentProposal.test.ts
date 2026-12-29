import { describe, expect, test } from "bun:test";
import { assistantRequestSchema, modelShotProposal, ruleShotProposal, shotPlanningPrompt } from "../src/modules/agent/agentProposal";

const shot = {
  shotId: "shot-2", title: "回头", script: "女孩在海边回头", videoPrompt: "黄昏海边，女孩缓慢回头",
  camera: "近景", transition: "硬切", targetDuration: 3, storyBeat: "发现朋友",
  startState: "女孩背对镜头", action: "回头", endState: "女孩看向朋友",
  storyBible: { premise: "朋友重逢", characters: "女孩穿白色外套", setting: "黄昏海边", visualRules: "暖色电影感" },
};

describe("single-shot assistant proposals", () => {
  test("rule fallback preserves the original input and clearly identifies its source", () => {
    const original = structuredClone(shot);
    const proposal = ruleShotProposal(shot, "动作更克制");
    expect(shot).toEqual(original);
    expect(proposal).toMatchObject({ shotId: shot.shotId, source: "rules", camera: shot.camera, endState: shot.endState });
    expect(proposal.script).toStartWith(shot.script);
    expect(proposal.videoPrompt).toContain("修改要求（待生成时执行）：动作更克制");
    expect(proposal.reason).toContain("未经过模型改写");
  });

  test("only accepts editable model fields and keeps the selected shot identity", () => {
    const original = structuredClone(shot);
    const proposal = modelShotProposal(shot, { source: "本地 Qwen", shots: [{
      shotId: "another-shot", script: " 女孩轻轻回头 ", videoPrompt: "暖光中缓慢回头", camera: "特写",
      transition: "淡出", storyBeat: "听见呼唤", action: "轻轻回头", endState: "视线停在朋友脸上",
      startState: "篡改开始状态", targetDuration: 15, continuityFrom: "unknown", storyBible: { characters: "换了人物" },
    }] }, "动作更克制");
    expect(proposal).toMatchObject({ shotId: shot.shotId, script: "女孩轻轻回头", camera: "特写", source: "qwen" });
    expect(Object.keys(proposal).sort()).toEqual(["shotId", "script", "videoPrompt", "camera", "transition", "storyBeat", "action", "endState", "source", "reason"].sort());
    expect(shot).toEqual(original);
  });

  test("keeps original field values for empty or incorrectly typed suggestions", () => {
    const proposal = modelShotProposal(shot, { source: "qwen", shots: [{ script: "  ", camera: 123, endState: null }] }, "微调");
    expect(proposal).toMatchObject({ script: shot.script, videoPrompt: shot.videoPrompt, camera: shot.camera, endState: shot.endState });
  });

  test("falls back for unavailable, non-single-shot, or rule-based results", () => {
    const fallback = ruleShotProposal(shot, "微调");
    expect(modelShotProposal(shot, null, "微调")).toEqual(fallback);
    expect(modelShotProposal(shot, { source: "Qwen", shots: [] }, "微调")).toEqual(fallback);
    expect(modelShotProposal(shot, { source: "Qwen", shots: [{}, {}] }, "微调")).toEqual(fallback);
    expect(modelShotProposal(shot, { source: "本地规则回退", shots: [{}] }, "微调")).toEqual(fallback);
  });

  test("includes continuity constraints and rejects oversized combined context", () => {
    const prompt = shotPlanningPrompt(shot, "动作更克制");
    expect(prompt).toContain("保留开始状态和时长，不新增镜头");
    expect(prompt).toContain(shot.storyBible.characters);
    expect(prompt).toContain(shot.startState);
    expect(() => shotPlanningPrompt({ ...shot, script: "长".repeat(6000), videoPrompt: "长".repeat(6000) }, "微调")).toThrow("当前镜头与故事设定过长");
  });

  test("rejects excessive request fields before planning", () => {
    expect(assistantRequestSchema.safeParse({ canvasId: "canvas-1", message: "长".repeat(2001), shot }).success).toBe(false);
    expect(assistantRequestSchema.safeParse({ canvasId: "canvas-1", message: "微调", shot: { ...shot, script: "长".repeat(6001) } }).success).toBe(false);
  });
});
