import type {InjectionKey} from "vue";
import type {Connection} from "@vue-flow/core";
import type {ImageBatch} from '../../api/workspace';
import type {MediaToolName} from '../../api/canvas';

export type CanvasNodeActions = {
    editImage: (id: string, mode?: 'inpaint' | 'lighting' | 'angle' | 'variation') => void;
    branchInputs: (ids: string[], type: 'imageGeneration' | 'videoGeneration') => void;
    flushSave: () => Promise<boolean>;
    prepareShotImage?: (nodeId: string) => void;
    adoptImage: (sourceId: string, batch: ImageBatch, asset: ImageBatch['assets'][number], video?: boolean) => void;
    duplicateNode: (id: string) => void;
    removeNode: (id: string) => void;
    openNodeMenu: (id: string, event: MouseEvent) => void;
    /** 打开素材库为节点挑选图片 / 视频，选中后直接替换节点的媒体地址。 */
    pickAssetForNode: (id: string) => void;
    /** 把节点当前的图片 / 视频输出保存进素材库。 */
    saveNodeToAssets: (id: string) => void;
    /** 触发普通媒体节点现有的本地上传入口。 */
    replaceNodeMedia: (id: string) => void;
    setNodeMedia?: (id: string, url: string, name?: string) => void;
    /** 用画布统一校验建立输入连线；成功返回 true。 */
    connectInput?: (connection: Connection) => boolean;
    /** 从素材库选择素材，复制进项目并创建素材节点，返回新节点 id。 */
    pickAssetForReference?: (kind: 'image' | 'text') => Promise<string | undefined>;
    /** 对视频节点运行确定性的 FFmpeg 工具，结果以派生节点提交。 */
    runMediaTool?: (id: string, request: { tool: MediaToolName; start?: number; duration?: number; timestamp?: number; rows?: number; cols?: number; yaw?: number; pitch?: number; fov?: number }) => Promise<boolean>;
    /** 从拉片分析节点记录的来源视频截取指定时间的画面。 */
    extractFrameAt?: (analysisNodeId: string, timestamp: number) => Promise<boolean>;
    /** 完整逐帧拉片：生成镜头片段、关键帧和原音轨结果节点。 */
    analyzeVideo?: (id: string) => Promise<boolean>;
    /** 用户手动触发 AI 拉片分析。 */
    describeFrames?: (id: string, options: { modelId?: string; prompt?: string }) => Promise<boolean>;
};

/** 节点组件通过注入调用画布级操作，避免在 Vue Flow 插槽里逐级转发事件。 */
export const canvasNodeActionsKey: InjectionKey<CanvasNodeActions> = Symbol("h3CanvasNodeActions");
