import type { ModelTaskType } from "../pages/workspace/workspaceApi";

export function openModelSetup(taskType: ModelTaskType) {
  window.dispatchEvent(new CustomEvent("open-model-setup", { detail: { taskType } }));
}
