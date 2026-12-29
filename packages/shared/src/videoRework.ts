import type { VideoReview } from "./videoReview";

export type ReviewReworkOrigin = { requestId: string; frameSetId: string; reviewRevision: number; sourceUrl: string; sourceVersionId?: string };
export type ReviewReworkVersion = {
  metadata?: import('./videoPresentation').MediaMetadata;
  firstFrameInfo?: import('./videoPresentation').FirstFrameInfo;
  id: string; url: string; promptId?: string; createdAt: number; elapsedMs?: number; finishedAt?: number; prompt: string; effectivePrompt: string;
  model: string; params: Record<string, string | number>; referenceImageUrl?: string;
  lastFrameImageUrl?: string; source: "single";
  reviewRework: ReviewReworkOrigin;
};
export type VideoReworkPreview = {
  projectId: string; frameSetId: string; canvasId: string; nodeId: string; title: string;
  sourceUrl: string; sourceVersionId?: string; modelId: string; modelName: string;
  basePrompt: string; sourceCreatedAt: number;
  prompt: string; params: Record<string, unknown>; referenceUrl?: string; lastFrameUrl?: string;
  review: VideoReview; fingerprint: string;
};
export type VideoRework = {
  runStartedAt?: number; elapsedMs?: number; finishedAt?: number;
  id: string; projectId: string; frameSetId: string; canvasId: string; nodeId: string;
  status: string; createdAt: number; jobId?: string; error?: string; version?: ReviewReworkVersion;
  sourceVersion: Omit<ReviewReworkVersion, "reviewRework">;
};
