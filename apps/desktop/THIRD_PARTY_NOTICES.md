# Desktop runtime components

XiaoF Video ships these runtime components separately from the application code.
No model weights or API credentials are included.

- Bun 1.4.4, supplied by Electrobun 2.0.7: MIT and third-party licenses.
  Source and notices: https://github.com/oven-sh/bun/tree/bun-v1.4.4
- Electrobun 2.0.7: MIT and third-party licenses.
  Source: https://github.com/blackboardsh/electrobun
- Microsoft Edge WebView2 Fixed Version Runtime 159.0.4402.55 (Windows x64).
  Distributed unmodified under the Microsoft WebView2 Runtime redistribution terms.
  The runtime directory includes Microsoft's license and third-party notices.
  Terms: https://www.microsoft.com/en-us/legal/terms-of-use
  Distribution: https://learn.microsoft.com/microsoft-edge/webview2/concepts/distribution
- FFmpeg 9.1 essentials build by Gyan (Windows x64), including ffprobe.
  These executables are separate subprocesses, built with GPL components including libx264.
  The original LICENSE, README and available documentation are included beside them.
  Exact binary build, build configuration, source references and corresponding source:
  https://github.com/GyanD/codexffmpeg/releases/tag/9.1
  https://www.gyan.dev/ffmpeg/builds/
  https://ffmpeg.org/releases/ffmpeg-9.1.tar.xz

The installer is generated using Inno Setup 7.1.1 (https://jrsoftware.org/isinfo.php).
Pinned download URLs and SHA256 digests are in scripts/prepare-runtime.ps1.
WebView2 is private to this application and is updated with a new application installer.

Optional local model installation (downloaded only after the user selects it):

- ComfyUI 0.49.0 Windows NVIDIA portable, with its Python, PyTorch, CUDA and
  bundled package notices retained in the installed directory. ComfyUI: GPL-3.0.
  https://github.com/Comfy-Org/ComfyUI/releases/tag/v0.49.0
- 7-Zip 25.01 standalone extra tools: LGPL and the included unRAR restrictions.
  Original license and copying files are retained beside the tools.
  https://github.com/ip7z/7zip/releases/tag/25.01
- Triton Windows 3.9.0.post30: MIT and the wheel's third-party notices.
  https://pypi.org/project/triton-windows/3.9.0.post30/
- CPython 3.13.14 NuGet package: PSF and bundled third-party licenses. Only
  development headers, import libraries and the original LICENSE.txt are used
  with the matching embedded Python so Triton works without Visual Studio.
  https://www.nuget.org/packages/python/3.13.14
- ComfyUI-sol-attn, pinned ModelScope archive: Apache-2.0; the original LICENSE
  remains with the custom node.
- H3 HiFi FL2VA weights and encoders: use is subject to the model publisher's
  terms, linked in the installation confirmation.
  https://modelscope.cn/models/l1ngzi/MiniMax-H3-16G-HiFi

Exact optional download URLs, revisions, sizes and SHA256 digests are in
apps/server/src/modules/localModels/catalog.ts. Optional packages are separate processes
and resources; they are not part of the desktop EXE.
