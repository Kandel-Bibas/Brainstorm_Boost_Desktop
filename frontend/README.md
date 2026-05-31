# Brainstorm Boost — Frontend (Desktop App)

The Tauri desktop application: a Next.js + React + TypeScript UI on top of a Rust core that handles audio capture, the local Whisper engine, and native OS integration.

> Most contributors should use the repo-root `make dev`, which starts the whisper server, the FastAPI backend, and this app together. The commands below are for working on the frontend in isolation.

## Features

- Real-time recording from microphone **and** system audio, mixed with RMS-based ducking.
- Live local transcription via the bundled Whisper server.
- Speaker diarization, summary templates, Deep Analysis panel, and a BlockNote rich-text editor.
- Native desktop integration (Tauri 2): file system, notifications, audio devices.
- Privacy-focused — transcription happens locally.

## Prerequisites

**macOS**
- Node.js v18+ and pnpm v8+ (`brew install node && npm install -g pnpm`)
- Rust (latest stable) — [rustup.rs](https://rustup.rs)
- **Full Xcode** (not just Command Line Tools) — required to build ScreenCaptureKit for system-audio capture.

**Windows**
- Node.js v18+ and pnpm v8+
- Rust (latest stable)
- Visual Studio Build Tools with the C++ workload
- Windows 10 or later

**Linux** — see [`../docs/building_in_linux.md`](../docs/building_in_linux.md).

## Project Structure

```
frontend/
├── src/             # Next.js frontend (React + TypeScript)
├── src-tauri/       # Rust core: audio pipeline, whisper engine, Tauri commands
├── public/          # Static assets
├── templates/       # Summary templates
└── package.json     # Dependencies and scripts
```

## Setup

```bash
git clone https://github.com/Kandel-Bibas/Brainstorm_Boost_Desktop.git
cd Brainstorm_Boost_Desktop/frontend
pnpm install
```

## Running

```bash
# Next.js dev server only (UI, no native shell) — port 3118
pnpm run dev

# Full Tauri development build (auto-detects GPU backend)
pnpm run tauri:dev
```

GPU-specific dev builds (when testing acceleration):

```bash
pnpm run tauri:dev:metal     # macOS Metal
pnpm run tauri:dev:cuda      # NVIDIA CUDA
pnpm run tauri:dev:vulkan    # AMD / Intel Vulkan
pnpm run tauri:dev:cpu       # CPU-only
```

macOS convenience scripts (clean build + logging):

```bash
./clean_run.sh            # clean build & run, info logging
./clean_run.sh debug      # debug logging
./clean_build.sh          # production build
```

Windows:

```cmd
clean_run_windows.bat     :: clean build & run
clean_build_windows.bat   :: production build
```

GPU-aware build scripts: `build-gpu.sh` / `build-gpu.bat` (auto-detect the GPU backend at build time).

## Whisper Transcription Server

The app talks to a local Whisper server (built from `backend/whisper.cpp`). In the full `make dev` workflow it is started for you. To run it manually:

```bash
cd ../backend/whisper-server-package
./run-server.sh --model models/ggml-small.bin --host 0.0.0.0 --port 8178 --language en
```

It serves at http://localhost:8178.

## Rust ↔ Frontend Communication

- **Commands** (frontend → Rust): `invoke('start_recording', { ... })`.
- **Events** (Rust → frontend): `listen('transcript-update', cb)`.

New Tauri commands are registered in [`src-tauri/src/lib.rs`](src-tauri/src/lib.rs). See the repo-root [`CLAUDE.md`](../CLAUDE.md) for the audio-module layout and command/event patterns.

## Troubleshooting

**macOS**
- Make scripts executable if needed: `chmod +x clean_run.sh clean_build.sh`.
- Grant **microphone** and **screen-recording** permissions (System Settings → Privacy & Security). Screen recording is required for system-audio capture.
- If the Whisper server won't start, check that port 8178 is free.

**Windows**
- Build errors usually mean Visual Studio Build Tools (C++ workload) are missing or incomplete.
- For audio-capture issues, check Windows microphone privacy settings.

## License

[MIT](../LICENSE.md). See the root README for full attribution.
