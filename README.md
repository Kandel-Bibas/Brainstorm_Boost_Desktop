<div align="center">

# Brainstorm Boost Desktop

**Turn meeting & brainstorm transcripts into ranked topics, action items, decisions, and speaker-attributed insights — privately, on your own machine.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE.md)
![Platform](https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-lightgrey)
![Built with Tauri](https://img.shields.io/badge/built%20with-Tauri%202-24C8DB?logo=tauri&logoColor=white)
![Frontend](https://img.shields.io/badge/frontend-Next.js%2014-black?logo=next.js)
![Backend](https://img.shields.io/badge/backend-FastAPI-009688?logo=fastapi&logoColor=white)
![Privacy](https://img.shields.io/badge/privacy-local--first-success)

</div>

---

Brainstorm Boost is a desktop app for **moderators and facilitators** who run group-thinking sessions and need usable output with minimal curation. It captures a meeting, transcribes it locally, identifies who said what, and then extracts the parts that matter — the decisions, the action items, the open risks, and the topics worth revisiting — each linked back to the exact moment in the transcript.

Transcription and audio processing run **entirely on your device**. Cloud LLMs are optional and only used for analysis if you explicitly configure a provider.

> **Built on [Meetily](https://github.com/Zackriya-Solutions/meeting-minutes) (MIT)** by Zackriya Solutions. Brainstorm Boost adds a structured-insight pipeline (deep analysis, diarization options, summary templates, word-level transcript navigation). See [Built on / Attribution](#built-on--attribution).

## Table of Contents

- [Features](#features)
- [How It Works](#how-it-works)
- [Quick Start](#quick-start)
- [Configuration](#configuration)
- [Architecture](#architecture)
- [Project Layout](#project-layout)
- [Development](#development)
- [Privacy](#privacy)
- [Built on / Attribution](#built-on--attribution)
- [License](#license)

## Features

- **Local-first transcription** — speech-to-text runs on-device via [`whisper.cpp`](https://github.com/ggerganov/whisper.cpp), with GPU acceleration (Metal on Apple Silicon; CUDA / Vulkan elsewhere). No audio leaves your machine for transcription.
- **Speaker diarization, your choice of engine** — pluggable diarizer with automatic fallback:
  - **Reverb** — open-source, no token required (the friction-free default).
  - **pyannote** — local, requires a free HuggingFace token.
  - **AssemblyAI** — optional cloud diarization (Universal-3).
- **Deep Analysis** — extracts **decisions, action items, and open risks** as expandable cards. Every item links to its source quote; click a citation and the transcript scrolls to (and highlights) the matching segment.
- **Word-level transcript navigation** — when WhisperX alignment is present, citations resolve to exact words; otherwise it falls back to chunk-level fuzzy matching.
- **Summary templates** — built-in templates for common formats: standard meeting, daily standup, project sync, retrospective, sales/client call, and therapy session.
- **Rich-text editing** — summaries render and edit in a [BlockNote](https://www.blocknotejs.org/) editor.
- **Import & re-transcribe** — bring in existing audio files and transcribe them with a model/language of your choosing (WhisperX batch pipeline; MLX-accelerated on Apple Silicon, `faster-whisper` fallback elsewhere).
- **Flexible LLM providers** — Ollama (local), Google Gemini, Anthropic Claude, OpenAI (or any OpenAI-compatible endpoint), Groq, and OpenRouter.
- **RAG chat & query** — index a meeting and ask questions against its transcript.
- **Professional audio capture** — records microphone and system audio simultaneously with RMS-based ducking and clipping prevention.

## How It Works

```
                  ┌──────────────────────── Desktop App (Tauri) ─────────────────────────┐
  Mic + System    │                                                                       │
  Audio  ───────► │  Rust audio pipeline  ──►  whisper.cpp (local STT, GPU-accelerated)   │
                  │        │                              │                                │
                  │        │                              ▼                                │
                  │        │                     Next.js UI (transcript, editor, panels)   │
                  └────────┼──────────────────────────────┼───────────────────────────────┘
                           │ HTTP / WebSocket              │ HTTP
                           ▼                               ▼
                  ┌──────────────────────── Backend (FastAPI) ───────────────────────────┐
                  │  SQLite (meetings, transcripts, words)                                 │
                  │  Diarization (Reverb / pyannote / AssemblyAI)                          │
                  │  Deep Analysis pipeline (SetFit + GLiNER + LLM)                        │
                  │  Summaries & RAG chat (Ollama / Gemini / Claude / OpenAI / …)          │
                  └────────────────────────────────────────────────────────────────────────┘
```

The desktop app is self-contained for recording and transcription. The FastAPI backend handles persistence, diarization, structured analysis, and LLM features. See [`docs/architecture.md`](docs/architecture.md) for detail.

## Quick Start

> **Primary supported path is macOS (Apple Silicon recommended).** Windows and Linux are supported via the per-component build scripts and the [build docs](docs/BUILDING.md) — see [Other platforms](#other-platforms).

### Prerequisites (macOS)

| Tool | Notes |
|------|-------|
| **Rust** (stable) | `rustup` — the `make` target offers to install it. |
| **Node.js + pnpm** | `brew install node && npm install -g pnpm` |
| **Python 3.11–3.13** | **Not 3.14** — it lacks prebuilt ML wheels. `brew install python@3.12` |
| **ffmpeg** | `brew install ffmpeg` (the setup checks for it). |
| **Full Xcode** | Required to build ScreenCaptureKit (system-audio capture). Command Line Tools alone are not enough. |

Brainstorm Boost also needs **microphone** and **screen-recording** permissions (the latter for system-audio capture on macOS 13+).

### One-time setup + run

```bash
git clone https://github.com/Kandel-Bibas/Brainstorm_Boost_Desktop.git
cd Brainstorm_Boost_Desktop

make setup     # interactive: API keys, Python venv, deps, models, pnpm install, whisper build
make dev       # runs whisper server + FastAPI backend + Tauri app together
```

`make setup` walks you through the required environment variables (see [Configuration](#configuration)). Run `make help` to see every target:

```
make setup         one-time: env keys, venv, deps, models, pnpm, whisper
make dev           run whisper + backend + frontend together
make check-env     re-run the interactive env-var prompts
make dev-whisper   whisper server only   (port 8178)
make dev-backend   FastAPI only          (port 5167)
make dev-frontend  Tauri app only
make stop          kill whisper + backend processes
make clean         remove venv, node_modules, whisper build
```

### Service endpoints (dev)

| Service | URL |
|---------|-----|
| Whisper server | http://localhost:8178 |
| Backend API | http://localhost:5167 (docs at `/docs`) |
| Frontend dev server | http://localhost:3118 |

### Other platforms

The `make` workflow targets macOS. On **Windows** and **Linux**, build each component directly:

- Frontend / desktop app: see [`frontend/README.md`](frontend/README.md) and `frontend/build-gpu.sh` / `frontend/build-gpu.bat`.
- Backend + whisper: see [`backend/README.md`](backend/README.md) (`build_whisper.sh` / `build_whisper.cmd`, then `clean_start_backend.sh` / `start_with_output.ps1`).
- Detailed guides: [`docs/BUILDING.md`](docs/BUILDING.md), [`docs/building_in_linux.md`](docs/building_in_linux.md), [`docs/GPU_ACCELERATION.md`](docs/GPU_ACCELERATION.md).

## Configuration

Backend configuration lives in `backend/.env` (git-ignored — **never commit real keys**). Create it interactively with `make check-env`, or copy the template:

```bash
cp backend/.env.example backend/.env
```

| Variable | Required? | Purpose |
|----------|-----------|---------|
| `HF_TOKEN` | For pyannote diarization | HuggingFace token — [hf.co/settings/tokens](https://hf.co/settings/tokens). Not needed if you use the Reverb or AssemblyAI diarizers. |
| `ASSEMBLYAI_API_KEY` | Optional | Cloud diarization via Universal-3. |
| `GOOGLE_API_KEY` | One LLM key required* | Google Gemini (used by the deep-analysis pipeline). |
| `ANTHROPIC_API_KEY` | One LLM key required* | Anthropic Claude. |
| `OPENAI_API_KEY` | One LLM key required* | OpenAI / any OpenAI-compatible endpoint. |
| `GROQ_API_KEY` | One LLM key required* | Groq. |
| `OPENROUTER_API_KEY` | One LLM key required* | OpenRouter. |

\* At least **one** LLM provider is required for summaries and deep analysis. Local **Ollama** needs no key — configure it from the app's settings instead.

## Architecture

A single desktop application (Tauri) pairs a Rust core for audio + local transcription with a Next.js UI. A separate FastAPI service provides persistence (SQLite), diarization, structured analysis, and LLM features.

Full breakdown — including the dual audio path (recording vs. VAD-filtered transcription) and the audio device module layout — is in [`docs/architecture.md`](docs/architecture.md) and [`CLAUDE.md`](CLAUDE.md).

## Project Layout

```
.
├── frontend/          # Tauri desktop app
│   ├── src/           #   Next.js + React + TypeScript UI
│   └── src-tauri/     #   Rust core: audio pipeline, whisper engine, IPC
├── backend/           # FastAPI server
│   ├── app/           #   API, DB, diarization, deep-analysis pipeline
│   └── whisper.cpp/   #   local STT engine (git submodule)
├── llama-helper/      # Rust sidecar for local LLM inference
├── scripts/           # dev helpers (env setup, update manifests)
├── docs/              # build, architecture, GPU guides
└── Makefile           # `make setup` / `make dev` dev workflow
```

## Development

- Build the whole stack with `make dev`, or run components individually (`make dev-backend`, `make dev-frontend`, `make dev-whisper`).
- Component docs: [`frontend/README.md`](frontend/README.md), [`backend/README.md`](backend/README.md), [`backend/API_DOCUMENTATION.md`](backend/API_DOCUMENTATION.md).
- Contribution guidelines: [`CONTRIBUTING.md`](CONTRIBUTING.md).
- Engineering notes and conventions for AI-assisted work: [`CLAUDE.md`](CLAUDE.md).

## Privacy

- Audio capture and **transcription are fully local** (whisper.cpp on your hardware).
- **Recordings and transcripts** are stored locally (SQLite + local files).
- **Diarization** can be fully local (Reverb / pyannote). The AssemblyAI engine is cloud-based and only used if you opt in with a key.
- **LLM analysis** uses whichever provider you configure. Use **Ollama** to keep everything on-device; cloud LLM keys send transcript content to that provider only when you trigger analysis.

See [`PRIVACY_POLICY.md`](PRIVACY_POLICY.md) for details.

## Built on / Attribution

Brainstorm Boost is a fork of **[Meetily](https://github.com/Zackriya-Solutions/meeting-minutes)** by **Zackriya Solutions**, used under the MIT License. The original copyright is retained in [`LICENSE.md`](LICENSE.md). This project is independent and not affiliated with or endorsed by Zackriya Solutions.

It also builds on excellent open-source work:

- [`whisper.cpp`](https://github.com/ggerganov/whisper.cpp) — local speech-to-text.
- [Screenpipe](https://github.com/mediar-ai/screenpipe) — audio capture techniques.
- [`transcribe-rs`](https://crates.io/crates/transcribe-rs) — transcription utilities.
- **Parakeet** by NVIDIA, with the [ONNX conversion by istupakov](https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx).
- [pyannote.audio](https://github.com/pyannote/pyannote-audio), Reverb, and [AssemblyAI](https://www.assemblyai.com/) for diarization.
- [BlockNote](https://www.blocknotejs.org/) for the rich-text editor.

## License

[MIT](LICENSE.md). Free to use, modify, and distribute, subject to the terms of the license.
