# System Architecture

Brainstorm Boost has two components:

1. **Desktop app** — a [Tauri](https://tauri.app/) application combining a Rust core (audio capture + local Whisper transcription) with a Next.js UI. This part is self-contained for recording and transcription.
2. **Backend** — a FastAPI service providing persistence (SQLite), speaker diarization, structured deep analysis, summaries, and RAG chat.

The app can record and transcribe on its own; meeting persistence, diarization, and analysis features require the backend running.

## High-Level Architecture Diagram

```mermaid
graph TD
    subgraph Desktop App (Tauri)
        A[Next.js UI<br/>transcript · editor · panels]
        B[Tauri Core / IPC]
        C[Audio Engine<br/>mic + system capture, mixing, VAD]
        D[Whisper Engine<br/>local STT, GPU-accelerated]
        A -- Tauri commands --> B
        B -- manages --> C
        C -- speech segments --> D
        D -- transcript events --> A
    end

    subgraph Backend (FastAPI)
        E[SQLite<br/>meetings · transcripts · words]
        F[Diarization<br/>Reverb / pyannote / AssemblyAI]
        G[Deep Analysis<br/>SetFit + GLiNER + LLM]
        H[Summaries & RAG chat<br/>Ollama / Gemini / Claude / OpenAI / …]
    end

    A -- HTTP / WebSocket --> E
    A -- HTTP --> F
    A -- HTTP --> G
    A -- HTTP --> H
```

## Component Details

### Desktop App (Tauri)

- **Next.js UI** — manage meetings, view the live transcript, edit summaries (BlockNote), and explore the Deep Analysis panel. Communicates with the Rust core via Tauri commands and listens for events (e.g. `transcript-update`).
- **Tauri Core** — owns the window, events, and the command surface exposed to the frontend.
- **Audio Engine** — captures microphone and system audio, mixes them (RMS-based ducking, clipping prevention) for recording, and applies Voice Activity Detection to send only speech to the transcription path. See the audio-module layout in [`../CLAUDE.md`](../CLAUDE.md).
- **Whisper Engine** — local speech-to-text via `whisper.cpp`, GPU-accelerated where available (Metal/CoreML on Apple Silicon, CUDA/Vulkan elsewhere). See [`GPU_ACCELERATION.md`](GPU_ACCELERATION.md).

### Backend (FastAPI)

- **Database** — local SQLite storing meeting metadata, transcripts, and (when WhisperX alignment is present) word-level timestamps for precise citation navigation.
- **Diarization** — a pluggable factory selects an engine and falls back automatically: Reverb (no token) → pyannote (`HF_TOKEN`) → AssemblyAI (`ASSEMBLYAI_API_KEY`).
- **Deep Analysis** — a hybrid pipeline (local SetFit classifier + GLiNER extraction + an LLM) that produces decisions, action items, and open risks, each tied to a source quote.
- **Summaries & RAG chat** — generated via the configured LLM provider (local Ollama, or a cloud provider key).

For the audio pipeline internals and the dual recording/transcription paths, see [`../CLAUDE.md`](../CLAUDE.md).
