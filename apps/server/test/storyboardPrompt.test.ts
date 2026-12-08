import { describe, expect, test } from "bun:test";
import { composeVideoPrompt } from "../src/serverApp";

describe("storyboard video prompt", () => {
  test("keeps a normal video node prompt unchanged", () => {
    expect(composeVideoPrompt({ prompt: "一只猫走过窗边" })).toBe("一只猫走过窗边");
  });

  test("combines the editable prompt with continuity constraints", () => {
    const result = composeVideoPrompt({
      prompt: "女孩翻到相册最后一页，镜头缓慢推近",
      continuity: {
        storyBible: {
          premise: "女孩从旧相册中发现往事",
          characters: "黑色长发，米白色毛衣",
          setting: "清晨卧室窗边",
          visualRules: "电影写实，暖色晨光，无字幕",
        },
        storyBeat: "发现照片背后的留言",
        startState: "女孩双手拿着翻开的旧相册",
        action: "翻到最后一页",
        endState: "女孩凝视留言，神情惊讶",
        continuityNotes: "必须承接上一镜头",
      },
    });
    expect(result).toContain("人物统一设定：黑色长发，米白色毛衣");
    expect(result).toContain("镜头开始状态：女孩双手拿着翻开的旧相册");
    expect(result).toContain("生成内容：女孩翻到相册最后一页，镜头缓慢推近");
  });
});
