export type LocalModelPhase =
    "not-installed"
    | "downloading"
    | "verifying"
    | "extracting"
    | "configuring"
    | "paused"
    | "installed"
    | "starting"
    | "running"
    | "stopped"
    | "failed";

export interface LocalModelFile {
    id: string;
    name: string;
    url: string;
    bytes: number;
    sha256: string;
    /** Relative to the installation directory. Only the bundled catalog supplies paths. */
    path: string;
    kind: "extractor" | "runtime" | "python-dev" | "nodes" | "wheel" | "model";
}

export interface LocalModelPackage {
    id: string;
    version: string;
    name: string;
    description: string;
    sourceUrl: string;
    licenseNote: string;
    minRamBytes: number;
    minVramBytes: number;
    minDriver: number;
    extraDiskBytes: number;
    files: LocalModelFile[];
}

export interface LocalHardware {
    platform: string;
    arch: string;
    release: string;
    ramTotal: number;
    ramFree: number;
    gpus: Array<{ index: number; name: string; vramBytes: number; driver: string; computeCapability: number }>;
    storage: { path: string; freeBytes: number; totalBytes: number } | null;
    warnings: string[];
    checkedAt: number;
}

export interface LocalCompatibility {
    supported: boolean;
    blockers: string[];
    warnings: string[];
    gpuIndex?: number;
    requiredDiskBytes: number;
}

export interface LocalModelInstallation {
    packageId: string;
    version: string;
    installationId: string;
    directory: string;
    phase: LocalModelPhase;
    installed: boolean;
    currentFile?: string;
    completedBytes: number;
    totalBytes: number;
    message: string;
    error?: string;
    baseUrl?: string;
    modelId?: string;
    updatedAt: number;
}

export interface LocalModelCatalog {
    defaultDirectory: string;
    packages: Array<LocalModelPackage & { downloadBytes: number }>;
    installations: LocalModelInstallation[];
}
