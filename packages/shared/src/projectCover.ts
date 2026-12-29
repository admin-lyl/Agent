export type CoverCandidate = { url: string; label: "成片封面" | "镜头画面" | "生成图片" | "参考图" };
export type ProjectCover = {
  candidates: CoverCandidate[];
  kind: "video" | "image" | "text";
  prompt?: string;
  status: "draft" | "running" | "failed" | "ready";
};
export type ProjectMedia = { kind: "image" | "video"; isFinal?: boolean; url: string; posterUrl?: string; canvasId: string; duration?: number; ratio?: string };
