import type { InjectionKey } from "vue";

export type CanvasNodeActions = {
  duplicateNode: (id: string) => void;
  removeNode: (id: string) => void;
  openNodeMenu: (id: string, event: MouseEvent) => void;
};

/** 节点组件通过注入调用画布级操作，避免在 Vue Flow 插槽里逐级转发事件。 */
export const canvasNodeActionsKey: InjectionKey<CanvasNodeActions> = Symbol("h3CanvasNodeActions");
