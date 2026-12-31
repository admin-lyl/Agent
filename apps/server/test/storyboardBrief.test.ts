import { describe, expect, test } from "bun:test";
import { buildStoryboardPlanningBrief, distributeShotDurations, modelDurationFor, parseStoryboardBrief } from "../src/modules/storyboard/storyboardBrief";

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

  test("extracts explicit copy placed inside square-bracketed CTA labels", () => {
    const brief = parseStoryboardBrief([
      "总时长：3秒",
      "分镜\t时间\t画面描述\t字幕/文案\t音效/配音\t转场",
      "1\t0:00–0:03\t产品落版\t【CTA：立即扫码】\t品牌音\t淡出",
      "2\t0:03–0:06\t海报推近\t【主标题：限时开启】\t鼓点\t硬切",
    ].join("\n"));

    expect(brief.explicitShots.map((shot) => shot.overlayText)).toEqual(["立即扫码", "限时开启"]);
  });

  test("recognizes numbered poster-ad timeline with clock timecodes, copy, sound and transitions", () => {
    const prompt = [
      "总时长：15秒",
      "画幅：9:16竖屏（海报/短视频通用，可改16:9）",
      "节奏：快切+卡点，前3秒抓眼球，中段信息密集，结尾落版",
      "",
      "分镜\t时间\t画面描述（供视频生成）\t字幕/文案\t音效/配音\t转场",
      "1\t0:00–0:03\t黑底中一束光打下，海报主视觉从模糊到清晰快速推近，主体居中，高对比色彩\t【主标题：一句话钩子】 例：这一次，不一样\t重低音“咚”+ 快速whoosh\t硬切/闪白",
      "2\t0:03–0:06\t海报局部特写快速横移：产品/人物/关键元素依次划过，背景轻微动态粒子\t【核心卖点1】 例：全新升级\t卡点“咔”声×3\t滑动转场",
      "3\t0:06–0:09\t海报全貌+动态文字浮层，关键信息高亮（价格/时间/地点/口号）\t【核心卖点2/行动信息】 例：限时开启\t节奏鼓点加强\t缩放转场",
      "4\t0:09–0:12\t人物/产品使用场景短镜头（1–2个快切），与海报色调统一\t【信任背书/场景词】 例：就在此刻\t配音短句（可选）\t快切",
      "5\t0:12–0:15\t海报完整落版居中，LOGO/二维码/CTA出现，背景光效收束\t【CTA】 例：立即扫码 / 点击了解\t收尾“叮”+ 品牌音\t淡出定格",
      "",
      "配音/字幕节奏建议",
      "0–3s： 不配音，只靠音效+大字幕抓注意力",
      "3–9s： 字幕逐条弹出，每条不超过6字，配音语速快而清晰",
      "12–15s： CTA字幕停留至少2秒，配音念出行动指令",
      "",
      "示例配音全文（约5–6秒有效语音）：",
      "“这一次，不一样。全新升级，限时开启。立即扫码，马上了解。”",
      "",
      "拍摄/生成提示：",
      "- 竖屏9:16，动态海报广告",
    ].join("\n");
    const brief = parseStoryboardBrief(prompt);

    expect(brief.settings).toMatchObject({
      targetDuration: 15, shotCount: 5, ratio: "9:16", pace: "快节奏",
      contentType: "advertisement", style: "动态海报广告",
    });
    expect(brief.explicitShots.map((shot) => shot.duration)).toEqual([3, 3, 3, 3, 3]);
    expect(brief.explicitShots.map((shot) => shot.transition)).toEqual(["硬切/闪白", "滑动转场", "缩放转场", "快切", "淡出定格"]);
    expect(brief.explicitShots[0]?.overlayText).toBe("这一次，不一样");
    expect(brief.explicitShots[1]?.overlayText).toBe("全新升级");
    expect(brief.explicitShots[4]?.overlayText).toBe("立即扫码 / 点击了解");
    expect(brief.explicitShots[0]?.audioCue).toBe("重低音“咚”+ 快速whoosh");
    expect(brief.settings.voice).toBe("这一次，不一样。全新升级，限时开启。立即扫码，马上了解。");
    expect(brief.settings.subtitleStyle).toContain("CTA字幕停留至少2秒");
    expect(brief.settings.ambience).toContain("品牌音");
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
