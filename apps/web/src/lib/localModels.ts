import {backendUnavailableMessage} from "./apiErrors";
import type {
    LocalModelCatalog,
    LocalModelInstallation,
    LocalHardware,
    LocalCompatibility
} from "../../../server/src/modules/localModels/types";

export type {
    LocalModelCatalog, LocalModelInstallation, LocalHardware, LocalCompatibility, LocalModelPackage
} from "../../../server/src/modules/localModels/types";

export class LocalModelAccessError extends Error {
}

async function request<T>(path = "", body?: unknown): Promise<T> {
    let response: Response;
    try {
        response = await fetch("/api/local-models" + path, body === undefined ? undefined : {
            method: "POST",
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify(body)
        });
    } catch {
        throw new Error(backendUnavailableMessage);
    }
    const result = await response.json();
    if (!response.ok) {
        const message = result.message || `本地模型操作失败：HTTP ${response.status}`;
        if (response.status === 403) throw new LocalModelAccessError(message);
        throw new Error(message);
    }
    return result.data as T;
}

export const listLocalModels = () => request<LocalModelCatalog>();
export const checkLocalHardware = (directory: string) => request<{
    hardware: LocalHardware;
    compatibility: Record<string, LocalCompatibility>
}>("/check", {directory});
export const installLocalModel = (id: string, directory?: string) => request<LocalModelInstallation>(`/${encodeURIComponent(id)}/install`, directory ? {directory} : {});
export const localModelAction = (id: string, action: "pause" | "start" | "stop" | "setDefault") => request<LocalModelInstallation>(`/${encodeURIComponent(id)}/${action}`, {});
export const readLocalModelLogs = (id: string) => request<{ text: string }>(`/${encodeURIComponent(id)}/logs`);

export function formatBytes(bytes: number) {
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
    const units = ["B", "KiB", "MiB", "GiB", "TiB"];
    const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
    return `${(bytes / 1024 ** index).toFixed(index > 1 ? 1 : 0)} ${units[index]}`;
}
