export const videoIssueTypes = ["subject", "anatomy", "distortion", "motion", "flicker", "composition", "text", "other"] as const;
export type VideoIssueType = typeof videoIssueTypes[number];
export const videoIssueLabels: Record<VideoIssueType, string> = {
  subject: "主体不一致", anatomy: "肢体异常", distortion: "画面变形", motion: "动作不自然",
  flicker: "闪烁或跳变", composition: "构图问题", text: "文字异常", other: "其他问题",
};
export type VideoFrameIssueInput = { frameIndex: number; categories: VideoIssueType[]; note: string };
export type VideoReviewInput = { issues: VideoFrameIssueInput[]; instructions: string };
export type VideoReview = {
  projectId: string; frameSetId: string; sourceUrl: string; revision: number; updatedAt: number;
  issues: Array<VideoFrameIssueInput & { timestamp: number }>;
  instructions: string;
};
