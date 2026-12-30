import type {InjectionKey} from "vue";
import type {ImageBatch} from '../../api/workspace';

export type CanvasNodeActions = {
    editImage: (id: string, mode?: 'inpaint' | 'lighting' | 'angle') => void;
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
};

/** 节点组件通过注入调用画布级操作，避免在 Vue Flow 插槽里逐级转发事件。 */
export const canvasNodeActionsKey: InjectionKey<CanvasNodeActions> = Symbol("h3CanvasNodeActions");
