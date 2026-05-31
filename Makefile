# Brainstorm Boost Desktop — dev workflow
# Entry points: `make setup` (one-time), `make dev` (run everything).

SHELL := /usr/bin/env bash
.ONESHELL:
.DEFAULT_GOAL := help

BACKEND_DIR     := backend
FRONTEND_DIR    := frontend
VENV            := $(BACKEND_DIR)/venv
PY              := $(VENV)/bin/python
PIP             := $(VENV)/bin/pip
# pin to a python with prebuilt ML wheels (3.14+ breaks pydantic-core/pyannote/torch)
PYTHON_BIN      := $(shell command -v python3.12 || command -v python3.11 || command -v python3.13)
WHISPER_MODEL   ?= small
WHISPER_PORT    ?= 8178
BACKEND_PORT    ?= 5167
# Optional: local directory holding the pre-trained SetFit `utterance_classifier`
# used by Deep Analysis. If set and present, `make models` copies it into the
# backend. Override with: make models SOURCE_MODELS=/path/to/models
SOURCE_MODELS   ?=

GREEN := \033[0;32m
BLUE  := \033[0;34m
YELL  := \033[1;33m
RED   := \033[0;31m
NC    := \033[0m

.PHONY: help setup check-env check-rust check-system venv deps models pnpm whisper llama-helper dev dev-whisper dev-backend dev-frontend stop clean

help:
	@printf "$(BLUE)Brainstorm Boost Desktop$(NC)\n\n"
	@printf "  $(GREEN)make setup$(NC)         one-time: env keys, venv, deps, models, pnpm, whisper\n"
	@printf "  $(GREEN)make dev$(NC)           run whisper + backend + frontend together\n"
	@printf "  $(GREEN)make check-env$(NC)     re-run interactive env-var prompts\n"
	@printf "  $(GREEN)make dev-whisper$(NC)   whisper server only (port $(WHISPER_PORT))\n"
	@printf "  $(GREEN)make dev-backend$(NC)   FastAPI only     (port $(BACKEND_PORT))\n"
	@printf "  $(GREEN)make dev-frontend$(NC)  Tauri app only\n"
	@printf "  $(GREEN)make stop$(NC)          kill whisper + backend processes\n"
	@printf "  $(GREEN)make clean$(NC)         remove venv, node_modules, whisper build\n"

# ---------- setup ----------

setup: check-env check-system check-rust venv deps models pnpm whisper llama-helper
	@printf "\n$(GREEN)✓ setup complete. Run: make dev$(NC)\n"

check-env:
	@bash scripts/check-env.sh

check-system:
	@if ! command -v ffmpeg >/dev/null 2>&1; then \
	  printf "$(YELL)ffmpeg missing — required by torchcodec/sentence-transformers$(NC)\n"; \
	  if command -v brew >/dev/null 2>&1; then \
	    read -r -p "Install via 'brew install ffmpeg'? [Y/n] " a; \
	    case "$$a" in [nN]*) printf "$(RED)aborting$(NC)\n"; exit 1 ;; esac; \
	    brew install ffmpeg; \
	  else \
	    printf "$(RED)install ffmpeg manually (homebrew recommended)$(NC)\n"; exit 1; \
	  fi; \
	else \
	  printf "$(GREEN)✓ ffmpeg$(NC)\n"; \
	fi
	@if [ "$$(uname)" = "Darwin" ]; then \
	  xcpath=$$(xcode-select -p 2>/dev/null || true); \
	  if [ ! -d "$$xcpath/Platforms/MacOSX.platform" ]; then \
	    printf "$(YELL)⚠ Full Xcode is required (Command Line Tools alone won't build cidre/ScreenCaptureKit)$(NC)\n"; \
	    printf "  1. Install Xcode from the App Store (~10GB)\n"; \
	    printf "  2. sudo xcode-select --switch /Applications/Xcode.app/Contents/Developer\n"; \
	    printf "  3. sudo xcodebuild -license accept\n"; \
	    read -r -p "Continue anyway? [y/N] " a; \
	    case "$$a" in [yY]*) : ;; *) exit 1 ;; esac; \
	  else \
	    printf "$(GREEN)✓ Xcode at $$xcpath$(NC)\n"; \
	  fi; \
	fi

check-rust:
	@if ! command -v cargo >/dev/null 2>&1; then \
	  if [ -f "$$HOME/.cargo/env" ]; then \
	    printf "$(YELL)cargo not on PATH but ~/.cargo exists — run: source ~/.cargo/env$(NC)\n"; \
	    exit 1; \
	  fi; \
	  printf "$(YELL)Rust not installed — Tauri requires it.$(NC)\n"; \
	  read -r -p "Install rustup now? [Y/n] " ans; \
	  case "$$ans" in [nN]*) printf "$(RED)aborting. Install manually: https://rustup.rs$(NC)\n"; exit 1 ;; esac; \
	  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --default-toolchain stable; \
	  printf "$(GREEN)✓ rustup installed. Run: source ~/.cargo/env && make dev$(NC)\n"; \
	else \
	  printf "$(GREEN)✓ cargo $$(cargo --version | awk '{print $$2}')$(NC)\n"; \
	fi

venv:
	@if [ -z "$(PYTHON_BIN)" ]; then \
	  printf "$(RED)✗ need python 3.11/3.12/3.13 (3.14 lacks ML wheels). Install: brew install python@3.12$(NC)\n"; \
	  exit 1; \
	fi
	@if [ -d "$(VENV)" ] && ! $(VENV)/bin/python -c 'import sys; exit(0 if sys.version_info < (3,14) else 1)' 2>/dev/null; then \
	  printf "$(YELL)existing venv uses python 3.14+, recreating with $(PYTHON_BIN)$(NC)\n"; \
	  rm -rf $(VENV); \
	fi
	@if [ ! -d "$(VENV)" ]; then \
	  printf "$(BLUE)creating venv with $(PYTHON_BIN)$(NC)\n"; \
	  $(PYTHON_BIN) -m venv $(VENV); \
	fi

deps: venv
	@printf "$(BLUE)installing python deps$(NC)\n"
	@$(PIP) install --quiet --upgrade pip
	@$(PIP) install --quiet -r $(BACKEND_DIR)/requirements.txt

models:
	@if [ -d "$(BACKEND_DIR)/app/models/utterance_classifier" ]; then \
	  printf "$(GREEN)✓ SetFit model present$(NC)\n"; \
	elif [ -n "$(SOURCE_MODELS)" ] && [ -d "$(SOURCE_MODELS)/utterance_classifier" ]; then \
	  printf "$(BLUE)copying SetFit classifier from $(SOURCE_MODELS)$(NC)\n"; \
	  mkdir -p $(BACKEND_DIR)/app/models; \
	  cp -R $(SOURCE_MODELS)/utterance_classifier $(BACKEND_DIR)/app/models/; \
	else \
	  printf "$(YELL)⚠ SetFit utterance_classifier not found. Deep Analysis stays disabled until$(NC)\n"; \
	  printf "$(YELL)  it exists at $(BACKEND_DIR)/app/models/utterance_classifier/.$(NC)\n"; \
	  printf "$(YELL)  If you have it elsewhere: make models SOURCE_MODELS=/path/to/models$(NC)\n"; \
	fi

pnpm:
	@printf "$(BLUE)installing frontend deps$(NC)\n"
	@cd $(FRONTEND_DIR) && pnpm install

llama-helper:
	@export PATH="$$HOME/.cargo/bin:$$PATH"; \
	triple=$$(rustc -vV | awk '/host:/ {print $$2}'); \
	dest="$(FRONTEND_DIR)/src-tauri/binaries/llama-helper-$$triple"; \
	if [ -f "$$dest" ]; then \
	  printf "$(GREEN)✓ llama-helper sidecar present$(NC)\n"; \
	  exit 0; \
	fi; \
	feat=""; \
	[ "$$(uname)" = "Darwin" ] && feat="--features metal"; \
	printf "$(BLUE)building llama-helper sidecar %s$(NC)\n" "$$feat"; \
	(cd llama-helper && cargo build $$feat) || exit 1; \
	mkdir -p $(FRONTEND_DIR)/src-tauri/binaries; \
	cp target/debug/llama-helper "$$dest"; \
	printf "$(GREEN)✓ sidecar at %s$(NC)\n" "$$dest"

whisper:
	@if [ ! -d "$(BACKEND_DIR)/whisper.cpp/examples/server" ]; then \
	  printf "$(BLUE)cloning whisper.cpp (submodule was lost during fork reset)$(NC)\n"; \
	  rm -rf $(BACKEND_DIR)/whisper.cpp; \
	  git clone --depth 1 --branch develop https://github.com/Zackriya-Solutions/whisper.cpp $(BACKEND_DIR)/whisper.cpp; \
	fi
	@if [ ! -d "$(BACKEND_DIR)/whisper-server-package" ]; then \
	  printf "$(BLUE)building whisper ($(WHISPER_MODEL))$(NC)\n"; \
	  cd $(BACKEND_DIR) && ./build_whisper.sh $(WHISPER_MODEL); \
	else \
	  printf "$(GREEN)✓ whisper already built$(NC)\n"; \
	fi

# ---------- dev ----------

dev:
	@printf "$(GREEN)starting whisper + backend + frontend$(NC)\n"
	@trap 'printf "\n$(YELL)stopping...$(NC)\n"; kill 0' INT TERM EXIT; \
	$(MAKE) -s dev-whisper & \
	sleep 3 && $(MAKE) -s dev-backend & \
	sleep 8 && $(MAKE) -s dev-frontend & \
	wait

dev-whisper:
	@lsof -ti :$(WHISPER_PORT) | xargs -r kill -9 2>/dev/null || true
	@cd $(BACKEND_DIR)/whisper-server-package && \
	  ./run-server.sh --model models/ggml-$(WHISPER_MODEL).bin --host 0.0.0.0 --port $(WHISPER_PORT) --language en

dev-backend:
	@lsof -ti :$(BACKEND_PORT) | xargs -r kill -9 2>/dev/null || true
	@set -a; [ -f $(BACKEND_DIR)/.env ] && source $(BACKEND_DIR)/.env; set +a; \
	cd $(BACKEND_DIR) && source venv/bin/activate && python app/main.py

dev-frontend:
	@if ! command -v cargo >/dev/null 2>&1; then \
	  if [ -f "$$HOME/.cargo/env" ]; then \
	    source "$$HOME/.cargo/env"; \
	  else \
	    printf "$(RED)cargo not found. Run: make check-rust$(NC)\n"; exit 1; \
	  fi; \
	fi; \
	export PATH="$$HOME/.cargo/bin:$$PATH"; \
	cd $(FRONTEND_DIR) && pnpm run tauri:dev

stop:
	@printf "$(YELL)killing whisper + backend$(NC)\n"
	@pkill -9 -f whisper-server 2>/dev/null || true
	@lsof -ti :$(BACKEND_PORT) | xargs -r kill -9 2>/dev/null || true
	@lsof -ti :$(WHISPER_PORT) | xargs -r kill -9 2>/dev/null || true
	@printf "$(GREEN)✓ stopped$(NC)\n"

clean:
	@printf "$(YELL)removing venv, node_modules, whisper build$(NC)\n"
	@rm -rf $(VENV) $(FRONTEND_DIR)/node_modules $(BACKEND_DIR)/whisper-server-package
	@printf "$(GREEN)✓ clean$(NC)\n"
