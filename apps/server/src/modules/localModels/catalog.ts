import type {LocalModelFile, LocalModelPackage} from "./types";

const modelRoot = "runtime/ComfyUI_windows_portable/ComfyUI/models/";

function weight(id: string, path: string, bytes: number, sha256: string, revision: string): LocalModelFile {
    return {
        id, name: path.split("/").pop()!, kind: "model", bytes, sha256, path: modelRoot + path,
        url: `https://modelscope.cn/models/l1ngzi/MiniMax-H3-16G-HiFi/resolve/${revision}/${path}`
    };
}

// All executable archives and weights are pinned by size + SHA256. No remote
// manifest, arbitrary command, "latest" URL, or developer machine path is used.
export const localModelPackages: LocalModelPackage[] = [{
    id: "h3-hifi-windows", version: "1", name: "H3 HiFi · Windows NVIDIA",
    description: "ComfyUI 0.49.0 + H3 HiFi FL2VA。支持文字与首帧图生成视频，固定 24 fps。",
    sourceUrl: "https://modelscope.cn/models/l1ngzi/MiniMax-H3-16G-HiFi",
    licenseNote: "模型遵循发布页的 MiniMax H3 使用条款；ComfyUI 为 GPL-3.0，Sol-Attn 为 Apache-2.0，其他依赖保留各自许可。",
    minRamBytes: 30 * 1024 ** 3, minVramBytes: 15 * 1024 ** 3, minDriver: 580.88,
    extraDiskBytes: 15 * 1024 ** 3,
    files: [
        {
            id: "extractor", name: "7-Zip 25.01", kind: "extractor", path: "downloads/7z2501-extra.7z", bytes: 1636158,
            sha256: "cd3cf38085c2cc6839cf72716dafb3175ae425f4fd34faafc6c0b64d618d307f",
            url: "https://www.7-zip.org/a/7z2501-extra.7z"
        },
        {
            id: "runtime",
            name: "ComfyUI 0.49.0 Windows NVIDIA（含 Python / PyTorch）",
            kind: "runtime",
            path: "downloads/ComfyUI_windows_portable_nvidia.7z",
            bytes: 2061674932,
            sha256: "e9b0c0ca2cb171082f814489e106e377aaa20034aa3a9acb3ffd32667e95405d",
            url: "https://github.com/Comfy-Org/ComfyUI/releases/download/v0.49.0/ComfyUI_windows_portable_nvidia.7z"
        },
        {
            id: "python-dev",
            name: "Python 3.13.14 编译依赖",
            kind: "python-dev",
            path: "downloads/python.3.13.14.nupkg",
            bytes: 14345376,
            sha256: "9ac15cfa6cab1115c83d48f2af55c554efa4d1bb044bbc4ab1c9d17ad426e16c",
            url: "https://api.nuget.org/v3-flatcontainer/python/3.13.14/python.3.13.14.nupkg"
        },
        {
            id: "nodes",
            name: "H3 Sol-Attn 节点",
            kind: "nodes",
            path: "downloads/ComfyUI-sol-attn-main.zip",
            bytes: 65457,
            sha256: "ac6a4b7f0c1df01c0365717c885704f785fe6e75a622744de31213318bae8a33",
            url: "https://modelscope.cn/models/l1ngzi/MiniMax-H3-16G-HiFi/resolve/34926221972653e74d206a51b1a55b31e3c72adf/ComfyUI-sol-attn-main.zip"
        },
        {
            id: "triton",
            name: "Triton Windows 3.9.0.post30",
            kind: "wheel",
            path: "downloads/triton_windows-3.9.0.post30-cp312-abi3-win_amd64.whl",
            bytes: 73158093,
            sha256: "a3d0034649de95a8bb19bd805b33d230c87af5a031fa26bddbb56b490acc2436",
            url: "https://files.pythonhosted.org/packages/e3/6a/3a5cead030ced5cca03b550a193f90d9a082d6be9d9310d0c6cb6bcc216c/triton_windows-3.9.0.post30-cp312-abi3-win_amd64.whl"
        },
        weight("dit", "diffusion_models/minimax_h3_fl2va_dit_16g.safetensors", 28364846456, "9b5a64b30140183fe886c3dd7dd3a6ed1513fb6d04187ee8af43c21a16ece1b6", "d7c008d6923de0706da369ca92356f76adc36547"),
        weight("text-encoder", "text_encoders/qwen3vl_text_encoder.safetensors", 30552489265, "1227805d3cbc93dfa94f59e003e294bd3b7ab2ea7ac283a8e64b54c6b736374f", "a05e5ad2a2bb63878196464205a03c6aefd2a8ae"),
        weight("audio-vae", "vae/minimax_h3_audio_vae_fp32.safetensors", 605254808, "8e505d95dd1561d47abd43d4238fd40d9bb1ae9e147ed0a4cba778d76ae4db48", "a05e5ad2a2bb63878196464205a03c6aefd2a8ae"),
        weight("video-vae", "vae/minimax_h3_video_vae_fp16.safetensors", 5207808496, "7c1f131492e7eddacaac9069a61b81bdd39de5cc96561e677c5eab1cdce5e522", "a05e5ad2a2bb63878196464205a03c6aefd2a8ae"),
    ],
}];

export const packageBytes = (pkg: LocalModelPackage) => pkg.files.reduce((total, file) => total + file.bytes, 0);
