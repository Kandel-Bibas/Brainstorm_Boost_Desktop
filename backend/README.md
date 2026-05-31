# Brainstorm Boost — Backend

FastAPI service for meeting persistence, speaker diarization, structured deep analysis, summaries, and RAG chat. It pairs with a local `whisper.cpp` server for speech-to-text and stores everything in SQLite.

> The easiest way to run the whole stack (whisper + this backend + desktop app) is `make dev` from the **repo root**. This document covers running and configuring the backend on its own.

## Contents

- [Quick Start](#quick-start)
- [Configuration](#configuration)
- [Services & Ports](#services--ports)
- [API Overview](#api-overview)
- [Docker (optional)](#docker-optional)
- [Manual Installation](#manual-installation)
- [Troubleshooting](#troubleshooting)
- [Script Reference](#script-reference)

## Quick Start

### Recommended: from the repo root

```bash
make setup        # one-time: env keys, venv, deps, whisper build, models
make dev-backend  # backend only (port 5167)
make dev-whisper  # whisper server only (port 8178)
```

### Standalone (macOS / Linux)

```bash
cd backend

# 1. Build the whisper.cpp server with a model (tiny | base | small | medium | large-v3 | …)
./build_whisper.sh small

# 2. Create your env file and add at least one LLM key (see Configuration)
cp .env.example .env

# 3. Start the backend (creates/activates venv, installs deps, runs the API)
./clean_start_backend.sh
```

### Windows

```powershell
cd backend
.\install_dependancies_for_windows.ps1   # run as Administrator (one-time)
.\build_whisper.cmd small
.\start_with_output.ps1
```

**Python version matters:** use **3.11, 3.12, or 3.13**. Python 3.14+ lacks prebuilt wheels for `pydantic-core`, `pyannote`, and `torch`.

## Configuration

Configuration lives in `backend/.env` — **git-ignored, never commit real keys**. Create it interactively from the repo root with `make check-env`, or copy the template and edit:

```bash
cp .env.example .env
```

| Variable | Required? | Purpose |
|----------|-----------|---------|
| `HF_TOKEN` | For pyannote diarization | HuggingFace token ([hf.co/settings/tokens](https://hf.co/settings/tokens)). Not needed for the Reverb or AssemblyAI diarizers. |
| `ASSEMBLYAI_API_KEY` | Optional | Cloud diarization (Universal-3). |
| `GOOGLE_API_KEY` | One LLM key required* | Google Gemini (deep-analysis pipeline). |
| `ANTHROPIC_API_KEY` | One LLM key required* | Anthropic Claude. |
| `OPENAI_API_KEY` | One LLM key required* | OpenAI / OpenAI-compatible endpoints. |
| `GROQ_API_KEY` | One LLM key required* | Groq. |
| `OPENROUTER_API_KEY` | One LLM key required* | OpenRouter. |

\* At least one LLM provider is required for summaries and deep analysis. Local **Ollama** needs no key.

### Diarization engines

A pluggable diarizer factory tries engines in order and falls back automatically:

- **Reverb** — open-source, no token. The default for new users.
- **pyannote** — local, needs `HF_TOKEN`.
- **AssemblyAI** — cloud, needs `ASSEMBLYAI_API_KEY`.

### Deep Analysis models

Deep Analysis uses a local SetFit `utterance_classifier` (plus GLiNER). If you have a pre-trained copy, place it at `backend/app/models/utterance_classifier/`, or point `make models` at it: `make models SOURCE_MODELS=/path/to/models`. Until then, Deep Analysis stays disabled and the rest of the app works normally.

## Services & Ports

| Service | URL | Notes |
|---------|-----|-------|
| Whisper server | http://localhost:8178 | local STT (`POST /inference`, WebSocket) |
| FastAPI backend | http://localhost:5167 | meeting APIs, analysis, LLM features |
| API docs (Swagger) | http://localhost:5167/docs | interactive; authoritative endpoint list |
| API docs (ReDoc) | http://localhost:5167/redoc | |

## API Overview

The full, always-current API is at **`/docs`** (Swagger). High-level groups:

- **Meetings** — list, fetch, rename, delete (`/get-meetings`, `/get-meeting/{id}`, `/save-meeting-title`, `/delete-meeting`).
- **Transcripts** — save and search (`/save-transcript`, `/search-transcripts`).
- **Summaries** — generate and store (`/process-transcript`, `/get-summary/{id}`, `/save-meeting-summary`).
- **Diarization & speakers** — run diarization, fetch/map speaker labels (`/api/diarize/{id}`, `/api/speakers/{id}`, `/api/speakers/{id}/map`).
- **Deep Analysis** — decisions / action items / open risks with source citations (`/api/deep-analysis/{id}`).
- **Analyze pipeline** — provider selection, progress, approve (`/analyze`, `/providers`, `/analyze/{id}/progress`).
- **Chat & RAG query** — index a meeting and ask questions (`/memory/{id}/index`, `/query`, `/chat`).
- **Config** — model/transcript settings and key checks (`/get-model-config`, `/save-model-config`, …).

See [`API_DOCUMENTATION.md`](API_DOCUMENTATION.md) for narrative detail.

## Docker (optional)

Docker scripts are provided for containerized deployment (CPU and NVIDIA GPU images). Allocate **8GB+ RAM** to Docker to avoid dropped audio chunks.

```bash
# macOS / Linux
./build-docker.sh cpu
./run-docker.sh start --interactive

# Windows (PowerShell)
.\build-docker.ps1 cpu
.\run-docker.ps1 start -Interactive
```

Useful commands: `run-docker.sh {start|stop|restart|logs|status|shell|models}`. Start options include `--model`, `--language`, `--gpu`, `--diarize`, `--translate`, `--detach`. See `./run-docker.sh --help`.

## Manual Installation

If you want full control instead of the helper scripts:

```bash
# System deps (macOS)
brew install python@3.12 cmake llvm libomp ffmpeg git

# Python deps (use a 3.11–3.13 interpreter)
python3.12 -m venv venv && source venv/bin/activate
pip install --upgrade pip
pip install -r requirements.txt

# Build whisper server
./build_whisper.sh small

# Run the API
python app/main.py
```

For LLM features you also need either a configured cloud provider key (above) or a local **Ollama** install.

## Troubleshooting

**Port already in use**
```bash
lsof -i :5167   # or :8178
kill -9 <PID>
```

**macOS build errors**
```bash
brew install cmake llvm libomp
chmod +x build_whisper.sh clean_start_backend.sh
```

**Wrong Python version** — recreate the venv with 3.11/3.12/3.13. From the repo root, `make venv` detects and recreates a 3.14+ venv automatically.

**Model download failures** — check disk space (models can exceed 1.5GB) and your network connection.

**Diarization fails** — confirm the engine's requirement is met: `HF_TOKEN` for pyannote, `ASSEMBLYAI_API_KEY` for AssemblyAI, or switch to Reverb (no token).

## Script Reference

| Script | Purpose |
|--------|---------|
| `build_whisper.sh` / `build_whisper.cmd` | Build the `whisper.cpp` server with a chosen model. |
| `clean_start_backend.sh` / `clean_start_backend.cmd` | Set up venv + deps and start the API. |
| `start_with_output.ps1` | Windows interactive setup + start. |
| `download-ggml-model.sh` / `.cmd` | Download a specific Whisper GGML model. |
| `set_env.sh` | Bootstrap `.env` from `.env.example` and prompt for keys. |
| `setup-db.sh` / `.ps1` | Database setup / migration helpers. |
| `build-docker.sh` / `run-docker.sh` (+ `.ps1`) | Build and run containerized deployments. |
| `install_dependancies_for_windows.ps1` | Windows one-time toolchain installer. |

**Available Whisper models:** `tiny`, `tiny.en`, `base`, `base.en`, `small`, `small.en`, `medium`, `medium.en`, `large-v1`, `large-v2`, `large-v3`, `large-v3-turbo` (plus `*-q5_1` / `*-q8_0` quantized variants).

## License

[MIT](../LICENSE.md). See the root README for full attribution.
