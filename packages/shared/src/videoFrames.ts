export type VideoFrame = { index: number; timestamp: number; url: string };
export type VideoFrames = {
    id: string;
    projectId: string;
    sourceUrl: string;
    status: "queued" | "running" | "ready" | "failed";
    completed: number;
    total: number;
    duration?: number;
    frames: VideoFrame[];
    posterUrl?: string;
    error?: string;
    updatedAt: number;
};
