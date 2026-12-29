import type { ModelTaskType } from "../api/workspace";

export type SettingsCategory = "text" | "image" | "media" | "local";

export function openModelSetup(taskType: ModelTaskType) {
  window.dispatchEvent(new CustomEvent("open-model-setup", { detail: { taskType } }));
}
