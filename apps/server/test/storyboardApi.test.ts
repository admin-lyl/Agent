import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import type { Server } from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/serverApp";
import { generatedAnalysisSchema, generatedPlanSchema } from "../src/modelText";

const originalStoryboardUrl = process.env.H3_STORYBOARD_URL;
let apiServer: Server | undefined;
let plannerServer: ReturnType<typeof Bun.serve> | undefined;
let database: Database | undefined;
let dataDirectory = "";
let baseUrl = "";
let plannerResult: Record<string, unknown> | undefined;
let receivedPlanningBrief = "";
let receivedPlannerStyle = "";

beforeEach(async () => {
  plannerResult = undefined;
  receivedPlanningBrief = "";
  receivedPlannerStyle = "";
  plannerServer = Bun.serve({
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      if (request.method === "POST" && url.pathname === "/api/storyboard" && plannerResult) {
        const body = await request.json() as { brief?: string; style?: string };
        receivedPlanningBrief = body.brief || "";
        receivedPlannerStyle = body.style || "";
        return Response.json({ planning_id: "test-plan" });
      }
      if (request.method === "GET" && url.pathname === "/api/storyboard/test-plan" && plannerResult) {
        return Response.json({ status: "complete", result: plannerResult });
      }
      return new Response("planner unavailable", { status: 503 });
    },
  });
  process.env.H3_STORYBOARD_URL = `http://127.0.0.1:${plannerServer.port}`;
  dataDirectory = mkdtempSync(join(tmpdir(), "h3-storyboard-api-"));
  database = new Database(":memory:");
  database.exec(`
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, directory TEXT NOT NULL UNIQUE, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL);
    CREATE TABLE canvases (id TEXT PRIMARY KEY, projectId TEXT NOT NULL, name TEXT NOT NULL, file TEXT NOT NULL, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL);
  `);
  apiServer = createApp(database, { dataDirectory }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    apiServer!.once("listening", resolve);
    apiServer!.once("error", reject);
  });
  const address = apiServer.address();
  if (!address || typeof address === "string") throw new Error("API test server failed to bind");
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterEach(async () => {
  if (apiServer) await new Promise<void>((resolve) => apiServer!.close(() => resolve()));
  plannerServer?.stop(true);
  database?.close();
  if (dataDirectory) rmSync(dataDirectory, { recursive: true, force: true });
  apiServer = undefined;
  plannerServer = undefined;
  database = undefined;
  dataDirectory = "";
  baseUrl = "";
  plannerResult = undefined;
  receivedPlanningBrief = "";
  receivedPlannerStyle = "";
  if (originalStoryboardUrl === undefined) delete process.env.H3_STORYBOARD_URL;
  else process.env.H3_STORYBOARD_URL = originalStoryboardUrl;
});

const example = [
  "视频主题：《海边散步的正确打开方式》",
  "时长：25 秒",
  "风格：轻喜剧、小反转、节奏轻快",
  "人物：两个朋友（A 和 B），A 认真文艺，B 全程拆台",
  "BGM：前段文艺钢琴，反转后切搞笑轻快节奏",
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
].join("\n");

function assistantFixture() {
  const file = join(dataDirectory, "assistant-canvas.json");
  const storyBible = { premise: "朋友重逢", characters: "正式人物：白色外套女孩", setting: "正式环境：黄昏海边", visualRules: "暖色电影感" };
  const shot = {
    shotId: "shot-1", title: "回头", script: "尚未保存的当前脚本", videoPrompt: "当前编辑中的画面",
    camera: "近景", transition: "硬切", targetDuration: 3, startState: "女孩背对镜头", endState: "女孩看向朋友",
    storyBible: { premise: "旧主线", characters: "旧快照人物", setting: "旧快照环境", visualRules: "旧视觉规则" },
  };
  writeFileSync(file, JSON.stringify({
    nodes: [
      { id: "video-1", type: "videoGeneration", data: { shotId: "shot-1", script: "磁盘中的原脚本", videoPrompt: "磁盘中的原提示词" } },
      { id: "script-1", type: "storyboardShot", data: { shotId: "shot-1", script: "磁盘中的原脚本" } },
    ],
    meta: { storyboard: { storyBible, style: "电影感" } },
  }), "utf8");
  database!.query("INSERT INTO projects (id, name, directory, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?)").run("project-1", "助手测试", dataDirectory, 1, 1);
  database!.query("INSERT INTO canvases (id, projectId, name, file, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)").run("canvas-1", "project-1", "画布", file, 1, 1);
  return { file, storyBible, shot, body: { canvasId: "canvas-1", message: "动作更克制", shot } };
}

async function requestAssistant(body: unknown) {
  return fetch(baseUrl + "/api/agent/chat", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
}

describe("single-shot assistant API", () => {
  test("returns a proposal without writing the canvas and uses the official story bible with current edits", async () => {
    const fixture = assistantFixture();
    const before = readFileSync(fixture.file, "utf8");
    plannerResult = { shots: [{ script: "女孩轻轻回头", videoPrompt: "黄昏海边轻轻回头", camera: "特写", endState: "女孩目光停在朋友身上", shotId: "unknown", targetDuration: 15 }] };
    const response = await requestAssistant(fixture.body);
    const payload = await response.json() as { data: { proposal: Record<string, unknown> } };
    expect(response.status).toBe(200);
    expect(payload.data.proposal).toMatchObject({ shotId: "shot-1", source: "qwen", script: "女孩轻轻回头" });
    expect(payload.data.proposal).not.toHaveProperty("targetDuration");
    expect(receivedPlanningBrief).toContain(fixture.shot.script);
    expect(receivedPlanningBrief).toContain(fixture.storyBible.characters);
    expect(receivedPlanningBrief).toContain(fixture.storyBible.setting);
    expect(receivedPlanningBrief).not.toContain("旧快照人物");
    expect(receivedPlanningBrief).not.toContain("旧快照环境");
    expect(readFileSync(fixture.file, "utf8")).toBe(before);
    expect(database!.query("SELECT updatedAt FROM canvases WHERE id = ?").get("canvas-1")).toEqual({ updatedAt: 1 });
  });

  test("returns an explicitly labeled rule proposal when the planner is unavailable", async () => {
    const fixture = assistantFixture();
    const response = await requestAssistant(fixture.body);
    const payload = await response.json() as { data: { proposal: Record<string, unknown> } };
    expect(response.status).toBe(200);
    expect(payload.data.proposal).toMatchObject({ source: "rules", shotId: "shot-1" });
    expect(payload.data.proposal.script).toBe(fixture.shot.script + "\n修改要求（待生成时执行）：动作更克制");
  });

  test("rejects unknown canvases, unknown shots, and missing projects", async () => {
    const fixture = assistantFixture();
    expect((await requestAssistant({ ...fixture.body, canvasId: "unknown" })).status).toBe(404);
    const wrongShot = await requestAssistant({ ...fixture.body, shot: { ...fixture.shot, shotId: "unknown" } });
    expect(wrongShot.status).toBe(400);
    expect((await wrongShot.json() as { message: string }).message).toBe("选中的镜头不属于此画布");
    database!.query("DELETE FROM projects WHERE id = ?").run("project-1");
    const missingProject = await requestAssistant(fixture.body);
    expect(missingProject.status).toBe(404);
    expect((await missingProject.json() as { message: string }).message).toBe("项目不存在");
  });

  test("rejects oversized combined context before calling the planner", async () => {
    const fixture = assistantFixture();
    const response = await requestAssistant({ ...fixture.body, shot: { ...fixture.shot, script: "长".repeat(6000), videoPrompt: "长".repeat(6000) } });
    expect(response.status).toBe(400);
    expect((await response.json() as { message: string }).message).toContain("当前镜头与故事设定过长");
    expect(receivedPlanningBrief).toBe("");
  });
});

describe("storyboard analyze and plan APIs", () => {
  test("normalizes Kimi string arrays in structured storyboard output", () => {
    const analysis = generatedAnalysisSchema.parse({
      detected: {
        title: "海边散步", targetDuration: "15", shotCount: "3", ratio: "16:9", style: "电影感", pace: "标准",
        characters: [{ name: "人物 A", clothes: ["白衣", "草帽"] }, { name: "人物 B" }],
        bgm: ["舒缓钢琴", "海浪声"], ambience: "海风",
        visualInstructions: [{ color: "暖色黄昏", camera: ["稳定", "缓慢"] }],
      },
      storyBible: {
        premise: "两个人在海边散步",
        characters: ["人物 A 穿白衣", "人物 B 穿蓝衣"],
        setting: "黄昏海边",
        visualRules: ["暖色电影感", "人物服装保持一致"],
      },
    });
    expect(analysis.detected).toMatchObject({
      targetDuration: 15, shotCount: 3, characters: "name：人物 A；clothes：白衣；草帽；name：人物 B", bgm: "舒缓钢琴；海浪声",
      visualInstructions: ["color：暖色黄昏；camera：稳定；缓慢"],
    });
    expect(analysis.storyBible).toMatchObject({
      characters: "人物 A 穿白衣；人物 B 穿蓝衣",
      visualRules: "暖色电影感；人物服装保持一致",
    });

    const plan = generatedPlanSchema.parse({
      title: "海边分镜",
      storyBible: {
        premise: "散步", characters: ["A", "B"], setting: "海边", visualRules: ["统一服装", "暖色"],
      },
      shots: [{ title: "同行", script: ["两人并肩", "沿海岸散步"], camera: ["中景", "缓慢跟拍"], narration: [] }],
    });
    expect(plan.storyBible?.characters).toBe("A；B");
    expect(plan.shots[0]).toMatchObject({ script: "两人并肩；沿海岸散步", camera: "中景；缓慢跟拍", narration: "" });

    const keyedShots = generatedPlanSchema.parse({
      title: "对象形式分镜",
      shots: {
        first: { title: "开始", script: { scene: "海边", action: ["相遇", "挥手"] } },
        second: { title: "结束", videoPrompt: ["夕阳", "两人离开"] },
      },
    });
    expect(keyedShots.shots).toHaveLength(2);
    expect(keyedShots.shots[0]?.script).toBe("scene：海边；action：相遇；挥手");
  });

  test("analyzes the complete authored timeline before planning", async () => {
    const response = await fetch(baseUrl + "/api/storyboard/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: example }),
    });
    const payload = await response.json() as { data: { detected: { targetDuration: number; shotCount: number; ratio: string }; explicitShots: Array<Record<string, unknown>> } };

    expect(response.status).toBe(200);
    expect(payload.data.detected).toMatchObject({ targetDuration: 25, shotCount: 8, ratio: "9:16" });
    expect(payload.data.explicitShots.map((shot) => shot.duration)).toEqual([3, 3, 3, 3, 4, 4, 3, 2]);
    expect(payload.data.explicitShots[0]).toMatchObject({ startTime: 0, endTime: 3, duration: 3, voiceType: "旁白",
      scene: "黄昏海边，A 张开双臂迎风，表情陶醉，B 在后面慢悠悠跟着",
      narrationRole: "A 内心",
      narration: "海边散步，要用心感受。",
    });
    expect(payload.data.explicitShots[1]?.subtitle).toBe("风、浪、夕阳，都是诗。");
    expect(payload.data.explicitShots[3]).toMatchObject({ voiceType: "台词", narrationRole: "A", narration: "怎么了？别破坏气氛。" });
    expect(payload.data.explicitShots[4]?.screenText).toBe("今日步数：328 步\n未达标");
    expect(payload.data.explicitShots[7]?.subtitle).toBe("海边散步，别忘了步数。\n本视频由 AI 脚本生成。");
  });

  test("analyzes and plans a poster ad without collapsing its five authored shots", async () => {
    const prompt = [
      "总时长：15秒", "画幅：9:16竖屏", "节奏：快切+卡点，前3秒抓眼球，中段信息密集，结尾落版",
      "分镜\t时间\t画面描述（供视频生成）\t字幕/文案\t音效/配音\t转场",
      "1\t0:00–0:03\t黑底中一束光打下，海报主视觉从模糊到清晰快速推近，主体居中，高对比色彩\t【主标题：一句话钩子】 例：这一次，不一样\t重低音“咚”+ 快速whoosh\t硬切/闪白",
      "2\t0:03–0:06\t海报局部特写快速横移：产品、人物、关键元素依次划过，背景轻微动态粒子\t【核心卖点1】 例：全新升级\t卡点“咔”声×3\t滑动转场",
      "3\t0:06–0:09\t海报全貌和动态文字浮层，关键信息高亮\t【核心卖点2/行动信息】 例：限时开启\t节奏鼓点加强\t缩放转场",
      "4\t0:09–0:12\t人物/产品使用场景短镜头，与海报色调统一\t【信任背书/场景词】 例：就在此刻\t配音短句（可选）\t快切",
      "5\t0:12–0:15\t海报完整落版居中，LOGO/二维码/CTA出现，背景光效收束\t【CTA】 例：立即扫码 / 点击了解\t收尾“叮”+ 品牌音\t淡出定格",
      "示例配音全文（约5–6秒有效语音）：",
      "“这一次，不一样。全新升级，限时开启。立即扫码，马上了解。”",
    ].join("\n");
    const response = await fetch(baseUrl + "/api/storyboard/plan", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt, duration: 15, shots: 5, ratio: "9:16", style: "动态海报广告", pace: "快节奏" }),
    });
    const payload = await response.json() as { data: { duration: number; shots: Array<{ duration: number; targetDuration: number; overlayText?: string; audioCue?: string; transition?: string; effectiveVideoPrompt?: string; startState?: string; endState?: string }>; storyBible?: { setting: string; visualRules: string }; audioPlan?: { voice: string; ambience: string }; detected?: { shotCount: number; contentType: string } } };

    expect(response.status).toBe(200);
    expect(payload.data.duration).toBe(15);
    expect(payload.data.detected).toMatchObject({ shotCount: 5, contentType: "advertisement" });
    expect(payload.data.shots.map((shot) => shot.targetDuration)).toEqual([3, 3, 3, 3, 3]);
    expect(payload.data.shots[0]).toMatchObject({ overlayText: "这一次，不一样", transition: "硬切/闪白" });
    expect(payload.data.shots[0]?.audioCue).toContain("重低音");
    expect(payload.data.shots[4]?.overlayText).toBe("立即扫码 / 点击了解");
    expect(payload.data.shots[0]?.effectiveVideoPrompt).toContain("不要直接生成文案文字");
    expect(payload.data.storyBible?.setting).toContain("允许主视觉、局部特写");
    expect(payload.data.audioPlan?.voice).toContain("这一次，不一样");
    expect(payload.data.audioPlan?.ambience).toContain("品牌音");
  });

  test("uses edited ratio, style and pace in continuity rules", async () => {
    const prompt = [
      "总时长：6秒",
      "画幅：9:16竖屏",
      "节奏：舒缓",
      "分镜\t时间\t画面描述\t字幕/文案\t音效/配音\t转场",
      "1\t0:00–0:03\t海报主视觉推近\t【主标题：全新升级】\t鼓点\t硬切",
      "2\t0:03–0:06\t产品完整落版\t【CTA：立即了解】\t品牌音\t淡出",
    ].join("\n");
    const response = await fetch(baseUrl + "/api/storyboard/plan", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt, duration: 6, shots: 2, ratio: "16:9", style: "高对比科技广告", pace: "快节奏" }),
    });
    const payload = await response.json() as { data: { ratio: string; style: string; storyBible: { visualRules: string } } };

    expect(response.status).toBe(200);
    expect(payload.data).toMatchObject({ ratio: "16:9", style: "高对比科技广告" });
    expect(payload.data.storyBible.visualRules).toContain("高对比科技广告");
    expect(payload.data.storyBible.visualRules).toContain("16:9");
    expect(payload.data.storyBible.visualRules).toContain("快节奏");
    expect(payload.data.storyBible.visualRules).not.toContain("9:16");
    expect(payload.data.storyBible.visualRules).not.toContain("舒缓");
  });

  test("keeps authored shot durations if declared total differs", async () => {
    const prompt = [
      "视频主题：《时间硬约束》",
      "时长：30 秒",
      "0-3s\t第一个明确镜头\t字幕：“第一幕”",
      "3-7s\t第二个明确镜头\t旁白（B）：“第二幕”",
    ].join("\n");
    const response = await fetch(baseUrl + "/api/storyboard/plan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt, duration: 30, shots: 2, ratio: "16:9", style: "电影感", pace: "标准" }),
    });
    const payload = await response.json() as { data: { duration: number; shots: Array<{ script: string; startTime?: number; endTime?: number; targetDuration: number; subtitle?: string; narration?: string; narrationRole?: string }> } };

    expect(response.status).toBe(200);
    expect(payload.data.duration).toBe(30);
    expect(payload.data.shots.map((shot) => shot.targetDuration)).toEqual([3, 4]);
    expect(payload.data.shots.map((shot) => [shot.startTime, shot.endTime])).toEqual([[0, 3], [3, 7]]);
    expect(payload.data.shots.map((shot) => shot.script)).toEqual(["第一个明确镜头", "第二个明确镜头"]);
    expect(payload.data.shots[0]?.subtitle).toBe("第一幕");
    expect(payload.data.shots[1]).toMatchObject({ narrationRole: "B", narration: "第二幕" });
  });

  test("keeps authored script and dialogue when Qwen rewrites its returned shot text", async () => {
    plannerResult = {
      title: "模型改写标题",
      durationSeconds: 25,
      shots: [
        { title: "改写镜头 1", seconds: 9, script: "完全不同的剧情", action: "一个宇航员驾驶飞船", camera: "低角度推进", videoPrompt: "宇航员驾驶飞船穿过星云", subtitle: "错误字幕", narration: "错误旁白" },
        ...Array.from({ length: 7 }, (_, index) => ({ title: `改写镜头 ${index + 2}`, seconds: 5, script: "改写镜头", action: "改写动作", camera: "中景", videoPrompt: "改写画面" })),
      ],
    };
    const response = await fetch(baseUrl + "/api/storyboard/plan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: example, duration: 25, shots: 8, ratio: "9:16", style: "轻喜剧", pace: "快节奏" }),
    });
    const payload = await response.json() as { data: { shots: Array<{ script: string; duration: number; targetDuration: number; subtitle?: string; narration?: string; narrationRole?: string; screenText?: string; videoPrompt: string; startState?: string; endState?: string }> } };

    expect(response.status).toBe(200);
    expect(payload.data.shots).toHaveLength(8);
    expect(payload.data.shots[0]).toMatchObject({
      script: "黄昏海边，A 张开双臂迎风，表情陶醉，B 在后面慢悠悠跟着",
      duration: 3,
      targetDuration: 3,
      narrationRole: "A 内心",
      narration: "海边散步，要用心感受。",
    });
    expect(payload.data.shots[0]?.videoPrompt).toContain("用户明确画面（最高优先级，必须保留");
    expect(payload.data.shots[0]?.videoPrompt).toContain("黄昏海边，A 张开双臂迎风");
    expect(payload.data.shots[0]?.videoPrompt).not.toContain("宇航员");
    expect(payload.data.shots[1]?.subtitle).toBe("风、浪、夕阳，都是诗。");
    expect(payload.data.shots[4]?.screenText).toBe("今日步数：328 步\n未达标");
    expect(payload.data.shots[4]?.videoPrompt).toContain("今日步数：328 步 / 未达标");
    expect(receivedPlanningBrief).toContain("用户画面：A 被打断，有点不耐烦：“怎么了？别破坏气氛。” B 把手机屏幕转过来");
    expect(receivedPlanningBrief).toContain("用户字幕：气氛终结者");
    expect(receivedPlanningBrief).toContain("用户台词（A）：怎么了？别破坏气氛。");
    expect(receivedPlanningBrief).toContain("画面内必须准确保留的文字：今日步数：328 步 / 未达标");
    expect(receivedPlannerStyle).toBe("auto");
    expect(payload.data.shots.slice(1).every((shot, index) => shot.startState === payload.data.shots[index]?.endState)).toBe(true);
  });
});
