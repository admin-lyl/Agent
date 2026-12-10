import { describe, expect, test } from "bun:test";
import { buildStoryboardPlanningBrief, distributeShotDurations, modelDurationFor, parseStoryboardBrief } from "../src/storyboardBrief";

describe("structured storyboard brief", () => {
  test("keeps explicit settings and timeline shots", () => {
    const brief = parseStoryboardBrief([
      "**视频主题：**《海风替我们说了很多话》",
      "**时长：** 30 秒",
      "**风格：** 温柔、治愈、慢节奏、电影感",
      "**人物：** 两个年轻人（A 和 B），并肩散步",
      "**BGM：** 轻柔钢琴 + 海浪环境音",
      "| 0-3s | 傍晚海边，暖金色夕阳 | 字幕：“有些话，不用急着说。” |",
      "| 3-6s | 两双鞋踩在湿沙上 | 旁白：“海风会替我们慢慢讲。” |",
      "| 6-10s | 两人并肩走 | 字幕：“并肩，就是最好的答案。” |",
      "| 10-15s | A 捡起贝壳递给 B | 旁白：“有些小事，值得被记住。” |",
      "| 15-20s | 两人继续走 | 字幕：“时间在这里，走得很慢。” |",
      "| 20-25s | 两人坐在沙滩边 | 旁白：“海会记得，我们来过。” |",
      "| 25-28s | 黑屏出大字：“海风替我们说了很多话。” | 主标题字幕 |",
      "| 28-30s | 黑屏小字收尾：“本视频由 AI 脚本生成，海风由本人去吹。” | 结尾字幕 |",
      "拍摄/生成提示：",
      "- 竖屏 9:16，暖金色调",
    ].join("\n"));
    expect(brief.settings).toMatchObject({ title: "海风替我们说了很多话", targetDuration: 30, shotCount: 8, ratio: "9:16", pace: "舒缓", explicitShotDurations: true });
    expect(brief.explicitShots.map((shot) => shot.duration)).toEqual([3, 3, 4, 5, 5, 5, 3, 2]);
    expect(brief.explicitShots[1]?.narration).toBe("海风会替我们慢慢讲。");
    expect(brief.explicitShots[0]?.subtitle).toBe("有些话，不用急着说。");
    expect(brief.explicitShots[6]?.subtitle).toBe("海风替我们说了很多话。");
    expect(brief.settings.visualInstructions).toContain("竖屏 9:16，暖金色调");
  });

  test("maps final-cut duration to supported generation buckets", () => {
    expect([2, 3, 4, 5, 6, 11].map(modelDurationFor)).toEqual([5, 5, 5, 5, 10, 15]);
    expect(distributeShotDurations(17, 3)).toEqual([5.6, 5.6, 5.8]);
  });

  test("recognizes a pasted tab-separated screenplay with role-labelled narration", () => {
    const brief = parseStoryboardBrief([
      "视频主题：《海边散步的正确打开方式》",
      "时长： 25 秒",
      "风格： 轻喜剧、小反转、节奏轻快",
      "人物： 两个朋友（A 和 B），A 认真文艺，B 全程拆台",
      "BGM： 前段文艺钢琴，反转后切搞笑轻快节奏",
      "时间\t画面（AI 生成提示词）\t字幕/旁白",
      "0-3s\t黄昏海边，A 张开双臂迎风，表情陶醉，B 在后面慢悠悠跟着\t旁白（A 内心）：“海边散步，要用心感受。”",
      "3-6s\tA 闭眼深呼吸，镜头给到海浪、夕阳、海鸥\t字幕：“风、浪、夕阳，都是诗。”",
      "6-9s\tB 低头看手机，突然停住，表情严肃\t旁白（B）：“等等。”",
      "9-12s\tA 被打断，有点不耐烦：“怎么了？别破坏气氛。” B 把手机屏幕转过来\t字幕：“气氛终结者”",
      "12-16s\t手机屏幕特写：运动步数显示“今日步数：328 步”，旁边一行小字“未达标”\t旁白（B）：“散步可以，步数得凑够。”",
      "16-20s\tA 愣住两秒，然后两人同时开始原地快走\t字幕：“文艺暂停，KPI 上线”",
      "20-23s\t两人在海边大步快走，背影一前一后\t旁白：“海风很浪漫，步数更现实。”",
      "23-25s\t黑屏出大字：“海边散步，别忘了步数。” 小字：“本视频由 AI 脚本生成。”\t结尾字幕",
      "拍摄提示：",
      "竖屏 9:16，前段暖金色调，反转后剪辑节奏加快。",
    ].join("\n"));

    expect(brief.settings).toMatchObject({ title: "海边散步的正确打开方式", targetDuration: 25, shotCount: 8, ratio: "9:16", pace: "快节奏" });
    expect(brief.explicitShots.map((shot) => shot.duration)).toEqual([3, 3, 3, 3, 4, 4, 3, 2]);
    expect(brief.explicitShots[0]).toMatchObject({ narrationRole: "A 内心", narration: "海边散步，要用心感受。" });
    expect(brief.explicitShots[1]?.subtitle).toBe("风、浪、夕阳，都是诗。");
    expect(brief.explicitShots[3]).toMatchObject({ voiceType: "台词", narrationRole: "A", narration: "怎么了？别破坏气氛。" });
    expect(brief.explicitShots[4]?.screenText).toBe("今日步数：328 步\n未达标");
    expect(brief.explicitShots[7]?.subtitle).toBe("海边散步，别忘了步数。\n本视频由 AI 脚本生成。");
    const qwenBrief = buildStoryboardPlanningBrief([
      "视频主题：《海边散步的正确打开方式》",
      "时长：25 秒",
      "0-3s\t黄昏海边，A 张开双臂迎风\t旁白（A 内心）：“海边散步，要用心感受。”",
    ].join("\n"));
    expect(qwenBrief).toContain("不得重新拆分、合并、调序");
    expect(qwenBrief).toContain("用户旁白（A 内心）：海边散步，要用心感受。");
  });
});
