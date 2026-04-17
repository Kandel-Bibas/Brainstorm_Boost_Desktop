from fastapi import FastAPI, HTTPException, BackgroundTasks
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel
import uvicorn
from typing import Optional, List
import logging
from dotenv import load_dotenv
from db import DatabaseManager
import json
from threading import Lock
from transcript_processor import TranscriptProcessor
import time

# --- Brainstorm Boost pipeline (Stage 2 merge) --------------------------------
# Ensure our schema extensions are applied on top of Meetily's SQLite DB, then
# wire our FastAPI routers for deep analysis, speaker mapping, chat, and query.
import database as bb_database
bb_database.init_db()

from routes.analyze import router as analyze_router
from routes.chat import router as chat_router
from routes.query import router as query_router
from routes.transcribe import router as transcribe_router, align_router

# Load environment variables
load_dotenv()

# Configure logger with line numbers and function names
logger = logging.getLogger(__name__)
logger.setLevel(logging.DEBUG)

# Create console handler with formatting
console_handler = logging.StreamHandler()
console_handler.setLevel(logging.DEBUG)

# Create formatter with line numbers and function names
formatter = logging.Formatter(
    '%(asctime)s - %(levelname)s - [%(filename)s:%(lineno)d - %(funcName)s()] - %(message)s',
    datefmt='%Y-%m-%d %H:%M:%S'
)
console_handler.setFormatter(formatter)

# Add handler to logger if not already added
if not logger.handlers:
    logger.addHandler(console_handler)

app = FastAPI(
    title="Meeting Summarizer API",
    description="API for processing and summarizing meeting transcripts",
    version="1.0.0"
)

# Configure CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],     # Allow all origins for testing
    allow_credentials=True,
    allow_methods=["*"],     # Allow all methods
    allow_headers=["*"],     # Allow all headers
    max_age=3600,            # Cache preflight requests for 1 hour
)

# Register Brainstorm Boost routers. Each router already uses `/api` as its
# prefix so the following endpoints are exposed:
#   POST /api/analyze                — Deep analysis trigger (with streaming)
#   GET  /api/analyze/{id}/progress  — SSE progress for deep analysis
#   POST /api/chat                   — Chat across meetings
#   POST /api/query                  — Semantic search across meetings
#   POST /api/transcribe/whisperx    — Start WhisperX transcription job
#   GET  /api/transcribe/whisperx/{job_id} — Get transcription job status
#   POST /api/align/{meeting_id}     — Start alignment backfill job
app.include_router(analyze_router)
app.include_router(chat_router)
app.include_router(query_router)
app.include_router(transcribe_router)
app.include_router(align_router)

# Global database manager instance for meeting management endpoints
db = DatabaseManager()

# New Pydantic models for meeting management
class Transcript(BaseModel):
    id: str
    text: str
    timestamp: str
    # Recording-relative timestamps for audio-transcript synchronization
    audio_start_time: Optional[float] = None
    audio_end_time: Optional[float] = None
    duration: Optional[float] = None

class MeetingResponse(BaseModel):
    id: str
    title: str

class MeetingDetailsResponse(BaseModel):
    id: str
    title: str
    created_at: str
    updated_at: str
    transcripts: List[Transcript]

class MeetingTitleUpdate(BaseModel):
    meeting_id: str
    title: str

class DeleteMeetingRequest(BaseModel):
    meeting_id: str

class SaveTranscriptRequest(BaseModel):
    meeting_title: str
    transcripts: List[Transcript]
    folder_path: Optional[str] = None  # NEW: Path to meeting folder (for new folder structure)

class SaveModelConfigRequest(BaseModel):
    provider: str
    model: str
    whisperModel: str
    apiKey: Optional[str] = None

class SaveTranscriptConfigRequest(BaseModel):
    provider: str
    model: str
    apiKey: Optional[str] = None

class TranscriptRequest(BaseModel):
    """Request model for transcript text, updated with meeting_id"""
    text: str
    model: str
    model_name: str
    meeting_id: str
    chunk_size: Optional[int] = 5000
    overlap: Optional[int] = 1000
    custom_prompt: Optional[str] = "Generate a summary of the meeting transcript."

class SummaryProcessor:
    """Handles the processing of summaries in a thread-safe way"""
    def __init__(self):
        try:
            self.db = DatabaseManager()

            logger.info("Initializing SummaryProcessor components")
            self.transcript_processor = TranscriptProcessor()
            logger.info("SummaryProcessor initialized successfully (core components)")
        except Exception as e:
            logger.error(f"Failed to initialize SummaryProcessor: {str(e)}", exc_info=True)
            raise

    async def process_transcript(self, text: str, model: str, model_name: str, chunk_size: int = 5000, overlap: int = 1000, custom_prompt: str = "Generate a summary of the meeting transcript.") -> tuple:
        """Process a transcript text"""
        try:
            if not text:
                raise ValueError("Empty transcript text provided")

            # Validate chunk_size and overlap
            if chunk_size <= 0:
                raise ValueError("chunk_size must be positive")
            if overlap < 0:
                raise ValueError("overlap must be non-negative")
            if overlap >= chunk_size:
                overlap = chunk_size - 1  # Ensure overlap is less than chunk_size

            # Ensure step size is positive
            step_size = chunk_size - overlap
            if step_size <= 0:
                chunk_size = overlap + 1  # Adjust chunk_size to ensure positive step

            logger.info(f"Processing transcript of length {len(text)} with chunk_size={chunk_size}, overlap={overlap}")
            num_chunks, all_json_data = await self.transcript_processor.process_transcript(
                text=text,
                model=model,
                model_name=model_name,
                chunk_size=chunk_size,
                overlap=overlap,
                custom_prompt=custom_prompt
            )
            logger.info(f"Successfully processed transcript into {num_chunks} chunks")

            return num_chunks, all_json_data
        except Exception as e:
            logger.error(f"Error processing transcript: {str(e)}", exc_info=True)
            raise

    def cleanup(self):
        """Cleanup resources"""
        try:
            logger.info("Cleaning up resources")
            if hasattr(self, 'transcript_processor'):
                self.transcript_processor.cleanup()
            logger.info("Cleanup completed successfully")
        except Exception as e:
            logger.error(f"Error during cleanup: {str(e)}", exc_info=True)

# Initialize processor
processor = SummaryProcessor()

# New meeting management endpoints
@app.get("/get-meetings", response_model=List[MeetingResponse])
async def get_meetings():
    """Get all meetings with their basic information"""
    try:
        meetings = await db.get_all_meetings()
        return [{"id": meeting["id"], "title": meeting["title"]} for meeting in meetings]
    except Exception as e:
        logger.error(f"Error getting meetings: {str(e)}", exc_info=True)
        raise HTTPException(status_code=500, detail=str(e))

@app.get("/get-meeting/{meeting_id}", response_model=MeetingDetailsResponse)
async def get_meeting(meeting_id: str):
    """Get a specific meeting by ID with all its details"""
    try:
        meeting = await db.get_meeting(meeting_id)
        if not meeting:
            raise HTTPException(status_code=404, detail="Meeting not found")
        return meeting
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error getting meeting: {str(e)}", exc_info=True)
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/save-meeting-title")
async def save_meeting_title(data: MeetingTitleUpdate):
    """Save a meeting title"""
    try:
        await db.update_meeting_title(data.meeting_id, data.title)
        return {"message": "Meeting title saved successfully"}
    except Exception as e:
        logger.error(f"Error saving meeting title: {str(e)}", exc_info=True)
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/delete-meeting")
async def delete_meeting(data: DeleteMeetingRequest):
    """Delete a meeting and all its associated data"""
    try:
        success = await db.delete_meeting(data.meeting_id)
        if success:
            return {"message": "Meeting deleted successfully"}
        else:
            raise HTTPException(status_code=500, detail="Failed to delete meeting")
    except Exception as e:
        logger.error(f"Error deleting meeting: {str(e)}", exc_info=True)
        raise HTTPException(status_code=500, detail=str(e))

async def process_transcript_background(process_id: str, transcript: TranscriptRequest, custom_prompt: str):
    """Background task to process transcript"""
    try:
        logger.info(f"Starting background processing for process_id: {process_id}")
        
        # Early validation for common issues
        if not transcript.text or not transcript.text.strip():
            raise ValueError("Empty transcript text provided")
        
        if transcript.model in ["claude", "groq", "openai"]:
            # Check if API key is available for cloud providers
            api_key = await processor.db.get_api_key(transcript.model)
            if not api_key:
                provider_names = {"claude": "Anthropic", "groq": "Groq", "openai": "OpenAI"}
                raise ValueError(f"{provider_names.get(transcript.model, transcript.model)} API key not configured. Please set your API key in the model settings.")

        _, all_json_data = await processor.process_transcript(
            text=transcript.text,
            model=transcript.model,
            model_name=transcript.model_name,
            chunk_size=transcript.chunk_size,
            overlap=transcript.overlap,
            custom_prompt=custom_prompt
        )

        # Create final summary structure by aggregating chunk results
        final_summary = {
            "MeetingName": "",
            "People": {"title": "People", "blocks": []},
            "SessionSummary": {"title": "Session Summary", "blocks": []},
            "CriticalDeadlines": {"title": "Critical Deadlines", "blocks": []},
            "KeyItemsDecisions": {"title": "Key Items & Decisions", "blocks": []},
            "ImmediateActionItems": {"title": "Immediate Action Items", "blocks": []},
            "NextSteps": {"title": "Next Steps", "blocks": []},
            # "OtherImportantPoints": {"title": "Other Important Points", "blocks": []},
            # "ClosingRemarks": {"title": "Closing Remarks", "blocks": []},
            "MeetingNotes": {
                "meeting_name": "",
                "sections": []
            }
        }

        # Process each chunk's data
        for json_str in all_json_data:
            try:
                json_dict = json.loads(json_str)
                if "MeetingName" in json_dict and json_dict["MeetingName"]:
                    final_summary["MeetingName"] = json_dict["MeetingName"]
                for key in final_summary:
                    if key == "MeetingNotes" and key in json_dict:
                        # Handle MeetingNotes sections
                        if isinstance(json_dict[key].get("sections"), list):
                            # Ensure each section has blocks array
                            for section in json_dict[key]["sections"]:
                                if not section.get("blocks"):
                                    section["blocks"] = []
                            final_summary[key]["sections"].extend(json_dict[key]["sections"])
                        if json_dict[key].get("meeting_name"):
                            final_summary[key]["meeting_name"] = json_dict[key]["meeting_name"]
                    elif key != "MeetingName" and key in json_dict and isinstance(json_dict[key], dict) and "blocks" in json_dict[key]:
                        if isinstance(json_dict[key]["blocks"], list):
                            final_summary[key]["blocks"].extend(json_dict[key]["blocks"])
                            # Also add as a new section in MeetingNotes if not already present
                            section_exists = False
                            for section in final_summary["MeetingNotes"]["sections"]:
                                if section["title"] == json_dict[key]["title"]:
                                    section["blocks"].extend(json_dict[key]["blocks"])
                                    section_exists = True
                                    break
                            
                            if not section_exists:
                                final_summary["MeetingNotes"]["sections"].append({
                                    "title": json_dict[key]["title"],
                                    "blocks": json_dict[key]["blocks"].copy() if json_dict[key]["blocks"] else []
                                })
            except json.JSONDecodeError as e:
                logger.error(f"Failed to parse JSON chunk for {process_id}: {e}. Chunk: {json_str[:100]}...")
            except Exception as e:
                logger.error(f"Error processing chunk data for {process_id}: {e}. Chunk: {json_str[:100]}...")

        # Update database with meeting name using meeting_id
        if final_summary["MeetingName"]:
            await processor.db.update_meeting_name(transcript.meeting_id, final_summary["MeetingName"])

        # Save final result
        if all_json_data:
            await processor.db.update_process(process_id, status="completed", result=json.dumps(final_summary))
            logger.info(f"Background processing completed for process_id: {process_id}")
        else:
            error_msg = "Summary generation failed: No chunks were processed successfully. Check logs for specific errors."
            await processor.db.update_process(process_id, status="failed", error=error_msg)
            logger.error(f"Background processing failed for process_id: {process_id} - {error_msg}")

    except ValueError as e:
        # Handle specific value errors (like API key issues)
        error_msg = str(e)
        logger.error(f"Configuration error in background processing for {process_id}: {error_msg}", exc_info=True)
        try:
            await processor.db.update_process(process_id, status="failed", error=error_msg)
        except Exception as db_e:
            logger.error(f"Failed to update DB status to failed for {process_id}: {db_e}", exc_info=True)
    except Exception as e:
        # Handle all other exceptions
        error_msg = f"Processing error: {str(e)}"
        logger.error(f"Error in background processing for {process_id}: {error_msg}", exc_info=True)
        try:
            await processor.db.update_process(process_id, status="failed", error=error_msg)
        except Exception as db_e:
            logger.error(f"Failed to update DB status to failed for {process_id}: {db_e}", exc_info=True)

@app.post("/process-transcript")
async def process_transcript_api(
    transcript: TranscriptRequest,
    background_tasks: BackgroundTasks
):
    """Process a transcript text with background processing"""
    try:
        # Create new process linked to meeting_id
        process_id = await processor.db.create_process(transcript.meeting_id)

        # Save transcript data associated with meeting_id
        await processor.db.save_transcript(
            transcript.meeting_id,
            transcript.text,
            transcript.model,
            transcript.model_name,
            transcript.chunk_size,
            transcript.overlap
        )

        custom_prompt = transcript.custom_prompt

        # Start background processing
        background_tasks.add_task(
            process_transcript_background,
            process_id,
            transcript,
            custom_prompt
        )

        return JSONResponse({
            "message": "Processing started",
            "process_id": process_id
        })

    except Exception as e:
        logger.error(f"Error in process_transcript_api: {str(e)}", exc_info=True)
        raise HTTPException(status_code=500, detail=str(e))

@app.get("/get-summary/{meeting_id}")
async def get_summary(meeting_id: str):
    """Get the summary for a given meeting ID"""
    try:
        result = await processor.db.get_transcript_data(meeting_id)
        if not result:
            return JSONResponse(
                status_code=404,
                content={
                    "status": "error",
                    "meetingName": None,
                    "meeting_id": meeting_id,
                    "data": None,
                    "start": None,
                    "end": None,
                    "error": "Meeting ID not found"
                }
            )

        status = result.get("status", "unknown").lower()
        logger.debug(f"Summary status for meeting {meeting_id}: {status}, error: {result.get('error')}")

        # Parse result data if available
        summary_data = None
        if result.get("result"):
            try:
                parsed_result = json.loads(result["result"])
                if isinstance(parsed_result, str):
                    summary_data = json.loads(parsed_result)
                else:
                    summary_data = parsed_result
                if not isinstance(summary_data, dict):
                    logger.error(f"Parsed summary data is not a dictionary for meeting {meeting_id}")
                    summary_data = None
            except json.JSONDecodeError as e:
                logger.error(f"Failed to parse JSON data for meeting {meeting_id}: {str(e)}")
                status = "failed"
                result["error"] = f"Invalid summary data format: {str(e)}"
            except Exception as e:
                logger.error(f"Unexpected error parsing summary data for {meeting_id}: {str(e)}")
                status = "failed"
                result["error"] = f"Error processing summary data: {str(e)}"

        # Transform summary data into frontend format if available - PRESERVE ORDER
        transformed_data = {}
        if isinstance(summary_data, dict) and status == "completed":
            # Add MeetingName to transformed data
            transformed_data["MeetingName"] = summary_data.get("MeetingName", "")

            # Map backend sections to frontend sections
            section_mapping = {
                # "SessionSummary": "key_points",
                # "ImmediateActionItems": "action_items",
                # "KeyItemsDecisions": "decisions",
                # "NextSteps": "next_steps",
                # "CriticalDeadlines": "critical_deadlines",
                # "People": "people"
            }

            # Add each section to transformed data
            for backend_key, frontend_key in section_mapping.items():
                if backend_key in summary_data and isinstance(summary_data[backend_key], dict):
                    transformed_data[frontend_key] = summary_data[backend_key]
            
            # Add meeting notes sections if available - PRESERVE ORDER AND HANDLE DUPLICATES
            if "MeetingNotes" in summary_data and isinstance(summary_data["MeetingNotes"], dict):
                meeting_notes = summary_data["MeetingNotes"]
                if isinstance(meeting_notes.get("sections"), list):
                    # Add section order array to maintain order
                    transformed_data["_section_order"] = []
                    used_keys = set()
                    
                    for index, section in enumerate(meeting_notes["sections"]):
                        if isinstance(section, dict) and "title" in section and "blocks" in section:
                            # Ensure blocks is a list to prevent frontend errors
                            if not isinstance(section.get("blocks"), list):
                                section["blocks"] = []
                                
                            # Convert title to snake_case key
                            base_key = section["title"].lower().replace(" & ", "_").replace(" ", "_")
                            
                            # Handle duplicate section names by adding index
                            key = base_key
                            if key in used_keys:
                                key = f"{base_key}_{index}"
                            
                            used_keys.add(key)
                            transformed_data[key] = section
                            # Only add to _section_order if the section was successfully added
                            transformed_data["_section_order"].append(key)

        response = {
            "status": "processing" if status in ["processing", "pending", "started"] else status,
            "meetingName": summary_data.get("MeetingName") if isinstance(summary_data, dict) else None,
            "meeting_id": meeting_id,
            "start": result.get("start_time"),
            "end": result.get("end_time"),
            "data": transformed_data if status == "completed" else None
        }

        if status == "failed":
            response["status"] = "error"
            response["error"] = result.get("error", "Unknown processing error")
            response["data"] = None
            response["meetingName"] = None
            logger.info(f"Returning failed status with error: {response['error']}")
            return JSONResponse(status_code=400, content=response)

        elif status in ["processing", "pending", "started"]:
            response["data"] = None
            return JSONResponse(status_code=202, content=response)

        elif status == "completed":
            if not summary_data:
                response["status"] = "error"
                response["error"] = "Completed but summary data is missing or invalid"
                response["data"] = None
                response["meetingName"] = None
                return JSONResponse(status_code=500, content=response)
            return JSONResponse(status_code=200, content=response)

        else:
            response["status"] = "error"
            response["error"] = f"Unknown or unexpected status: {status}"
            response["data"] = None
            response["meetingName"] = None
            return JSONResponse(status_code=500, content=response)

    except Exception as e:
        logger.error(f"Error getting summary for {meeting_id}: {str(e)}", exc_info=True)
        return JSONResponse(
            status_code=500,
            content={
                "status": "error",
                "meetingName": None,
                "meeting_id": meeting_id,
                "data": None,
                "start": None,
                "end": None,
                "error": f"Internal server error: {str(e)}"
            }
        )

@app.post("/save-transcript")
async def save_transcript(request: SaveTranscriptRequest):
    """Save transcript segments for a meeting without processing"""
    try:
        logger.info(f"Received save-transcript request for meeting: {request.meeting_title}")
        logger.info(f"Number of transcripts to save: {len(request.transcripts)}")

        # Log first transcript timestamps for debugging
        if request.transcripts:
            first = request.transcripts[0]
            logger.debug(f"First transcript: audio_start_time={first.audio_start_time}, audio_end_time={first.audio_end_time}, duration={first.duration}")

        # Generate a unique meeting ID
        meeting_id = f"meeting-{int(time.time() * 1000)}"

        # Save the meeting with folder path (if provided)
        await db.save_meeting(meeting_id, request.meeting_title, folder_path=request.folder_path)

        # Save each transcript segment with NEW timestamp fields for playback sync
        for transcript in request.transcripts:
            await db.save_meeting_transcript(
                meeting_id=meeting_id,
                transcript=transcript.text,
                timestamp=transcript.timestamp,
                summary="",
                action_items="",
                key_points="",
                # NEW: Recording-relative timestamps for audio-transcript synchronization
                audio_start_time=transcript.audio_start_time,
                audio_end_time=transcript.audio_end_time,
                duration=transcript.duration
            )

        logger.info("Transcripts saved successfully")
        return {"status": "success", "message": "Transcript saved successfully", "meeting_id": meeting_id}
    except Exception as e:
        logger.error(f"Error saving transcript: {str(e)}", exc_info=True)
        raise HTTPException(status_code=500, detail=str(e))

@app.get("/get-model-config")
async def get_model_config():
    """Get the current model configuration"""
    model_config = await db.get_model_config()
    if model_config:
        api_key = await db.get_api_key(model_config["provider"])
        if api_key != None:
            model_config["apiKey"] = api_key
    return model_config

@app.post("/save-model-config")
async def save_model_config(request: SaveModelConfigRequest):
    """Save the model configuration"""
    await db.save_model_config(request.provider, request.model, request.whisperModel)
    if request.apiKey != None:
        await db.save_api_key(request.apiKey, request.provider)
    return {"status": "success", "message": "Model configuration saved successfully"}  

@app.get("/get-transcript-config")
async def get_transcript_config():
    """Get the current transcript configuration"""
    transcript_config = await db.get_transcript_config()
    if transcript_config:
        transcript_api_key = await db.get_transcript_api_key(transcript_config["provider"])
        if transcript_api_key != None:
            transcript_config["apiKey"] = transcript_api_key
    return transcript_config

@app.post("/save-transcript-config")
async def save_transcript_config(request: SaveTranscriptConfigRequest):
    """Save the transcript configuration"""
    await db.save_transcript_config(request.provider, request.model)
    if request.apiKey != None:
        await db.save_transcript_api_key(request.apiKey, request.provider)
    return {"status": "success", "message": "Transcript configuration saved successfully"}

class GetApiKeyRequest(BaseModel):
    provider: str

@app.post("/get-api-key")
async def get_api_key(request: GetApiKeyRequest):
    try:
        return await db.get_api_key(request.provider)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/get-transcript-api-key")
async def get_transcript_api_key(request: GetApiKeyRequest):
    try:
        return await db.get_transcript_api_key(request.provider)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

class MeetingSummaryUpdate(BaseModel):
    meeting_id: str
    summary: dict

@app.post("/save-meeting-summary")
async def save_meeting_summary(data: MeetingSummaryUpdate):
    """Save a meeting summary"""
    try:
        await db.update_meeting_summary(data.meeting_id, data.summary)
        return {"message": "Meeting summary saved successfully"}
    except ValueError as ve:
        logger.error(f"Value error saving meeting summary: {str(ve)}")
        raise HTTPException(status_code=404, detail=str(ve))
    except Exception as e:
        logger.error(f"Error saving meeting summary: {str(e)}", exc_info=True)
        raise HTTPException(status_code=500, detail=str(e))

class SearchRequest(BaseModel):
    query: str

@app.post("/search-transcripts")
async def search_transcripts(request: SearchRequest):
    """Search through meeting transcripts for the given query"""
    try:
        results = await db.search_transcripts(request.query)
        return JSONResponse(content=results)
    except Exception as e:
        logger.error(f"Error searching transcripts: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))

# --- Brainstorm Boost: deep-analysis + speaker mapping endpoints -------------
#
# These match the design spec (§ "Python Backend Integration"). The richer
# streaming analyze endpoint lives in routes/analyze.py; the endpoints below
# are the thin control-surface the frontend polls/triggers.

class SpeakerMappingRequest(BaseModel):
    mapping: dict  # e.g. {"SPEAKER_00": "Alice", "SPEAKER_01": "Bob"}


class DeepAnalysisRequest(BaseModel):
    provider: Optional[str] = None
    model: Optional[str] = None


def _find_audio_file(folder_path: Optional[str]):
    if not folder_path:
        return None
    from pathlib import Path as _Path
    folder = _Path(folder_path)
    for name in ("audio.mp4", "audio.wav", "audio.m4a", "audio.mp3"):
        candidate = folder / name
        if candidate.exists():
            return candidate
    return None


def _build_speaker_labeled_transcript(meeting_id: str, meeting: dict) -> str:
    """Build a transcript with speaker prefixes.

    Priority:
      1. speakers_json.utterances (from diarization) + speaker_mapping_json
      2. Meetily's transcripts.speaker column if populated
      3. Plain concatenation (no speakers)
    """
    import json as _json

    speakers_json = meeting.get("speakers_json")
    mapping_json = meeting.get("speaker_mapping_json") or {}
    if isinstance(mapping_json, str):
        try:
            mapping_json = _json.loads(mapping_json)
        except Exception:
            mapping_json = {}

    def _label(raw: str) -> str:
        return mapping_json.get(raw, raw) if raw else "Unknown"

    if isinstance(speakers_json, str):
        try:
            speakers_json = _json.loads(speakers_json)
        except Exception:
            speakers_json = None

    utterances = None
    if isinstance(speakers_json, dict):
        utterances = speakers_json.get("utterances")

    if utterances and isinstance(utterances, list):
        lines = []
        for u in utterances:
            spk = _label(u.get("speaker") or "Unknown")
            ts = u.get("timestamp") or ""
            text = (u.get("text") or "").strip()
            if not text:
                continue
            prefix = f"[{ts}] " if ts else ""
            lines.append(f"{prefix}{spk}: {text}")
        if lines:
            return "\n".join(lines)

    # Fallback: Meetily transcripts table. Use speaker column if present.
    with bb_database.get_connection() as conn:
        rows = conn.execute(
            "SELECT transcript, speaker, timestamp FROM transcripts "
            "WHERE meeting_id = ? ORDER BY timestamp",
            (meeting_id,),
        ).fetchall()
    lines = []
    for r in rows:
        text = (r[0] or "").strip()
        if not text:
            continue
        spk = _label(r[1] or "Unknown")
        lines.append(f"{spk}: {text}" if spk and spk != "Unknown" else text)
    if lines:
        return "\n".join(lines)

    return meeting.get("raw_transcript") or ""


class DiarizeRequest(BaseModel):
    provider: Optional[str] = None  # "local" (pyannote, default) | "assemblyai"
    num_speakers: Optional[int] = None
    min_speakers: Optional[int] = None
    max_speakers: Optional[int] = None


# In-memory transient error store so the frontend can show a useful message
# when diarization fails. Cleared on next successful run.
DIARIZE_ERRORS: dict[str, str] = {}


@app.post("/api/diarize/{meeting_id}")
async def trigger_diarize(
    meeting_id: str,
    background_tasks: BackgroundTasks,
    request: DiarizeRequest = DiarizeRequest(),
):
    """Run pyannote diarization only. Saves speakers_json with per-speaker
    summary AND the full timed utterances list used by deep-analysis.

    Pass num_speakers (or min/max) to guide clustering — pyannote undersegments
    badly on short recordings without a hint."""
    meeting = bb_database.get_meeting(meeting_id)
    if not meeting:
        raise HTTPException(status_code=404, detail="Meeting not found")

    audio_file = _find_audio_file(meeting.get("folder_path"))
    if audio_file is None:
        raise HTTPException(status_code=400, detail="No audio file found for this meeting")

    # Reuse analysis_status column with a 'diarizing' value so frontend can poll.
    bb_database.update_analysis_status(meeting_id, "diarizing")

    def _run():
        import json as _json
        try:
            provider = (request.provider or "local").lower()
            logger.info(
                "Diarizing %s for meeting %s via %s (num=%s min=%s max=%s)",
                audio_file, meeting_id, provider,
                request.num_speakers, request.min_speakers, request.max_speakers,
            )
            if provider == "assemblyai":
                from assemblyai_engine import diarize_audio_file_cloud
                utterances = diarize_audio_file_cloud(audio_file)
            else:
                from stt_engine import diarize_audio_file
                utterances = diarize_audio_file(
                    audio_file,
                    num_speakers=request.num_speakers,
                    min_speakers=request.min_speakers,
                    max_speakers=request.max_speakers,
                )

            speakers: dict[str, dict] = {}
            for u in utterances:
                label = u.get("speaker", "Unknown")
                bucket = speakers.setdefault(
                    label, {"utterance_count": 0, "sample_texts": []}
                )
                bucket["utterance_count"] += 1
                if len(bucket["sample_texts"]) < 2 and u.get("text"):
                    bucket["sample_texts"].append(u["text"])

            payload = {
                "speakers": speakers,
                "utterances": utterances,
            }
            # Store as JSON string in speakers_json column (it holds either shape).
            with bb_database.get_connection() as conn:
                conn.execute(
                    "UPDATE meetings SET speakers_json = ? WHERE id = ?",
                    (_json.dumps(payload), meeting_id),
                )
                conn.commit()
            DIARIZE_ERRORS.pop(meeting_id, None)
            bb_database.update_analysis_status(meeting_id, "diarized")
        except Exception as e:
            logger.exception("Diarization failed for %s: %s", meeting_id, e)
            DIARIZE_ERRORS[meeting_id] = f"{type(e).__name__}: {e}"
            bb_database.update_analysis_status(meeting_id, "diarize_failed")

    background_tasks.add_task(_run)
    return {"meeting_id": meeting_id, "status": "diarizing"}


@app.get("/api/diarize/{meeting_id}/status")
async def diarize_status(meeting_id: str):
    meeting = bb_database.get_meeting(meeting_id)
    if not meeting:
        raise HTTPException(status_code=404, detail="Meeting not found")
    audio_file = _find_audio_file(meeting.get("folder_path"))
    sj = meeting.get("speakers_json")
    speakers = sj.get("speakers") if isinstance(sj, dict) and "speakers" in sj else sj
    return {
        "meeting_id": meeting_id,
        "status": meeting.get("analysis_status") or "pending",
        "has_audio": audio_file is not None,
        "speakers": speakers,
        "mapping": meeting.get("speaker_mapping_json"),
        "error": DIARIZE_ERRORS.get(meeting_id),
    }


@app.post("/api/deep-analysis/{meeting_id}")
async def trigger_deep_analysis(
    meeting_id: str,
    background_tasks: BackgroundTasks,
    request: DeepAnalysisRequest = DeepAnalysisRequest(),
):
    """Kick off Tier-2 deep analysis in the background.

    This marks the meeting as `running` and delegates to the hybrid pipeline.
    The frontend subscribes to `/api/analyze/{meeting_id}/progress` (SSE) for
    fine-grained streaming, or polls `/api/deep-analysis/{meeting_id}/status`.
    """
    meeting = bb_database.get_meeting(meeting_id)
    if not meeting:
        raise HTTPException(status_code=404, detail="Meeting not found")

    bb_database.update_analysis_status(meeting_id, "running")

    def _run():
        try:
            # Deep analysis assumes diarization already ran (or was skipped).
            # Build a speaker-labeled transcript so the LLM can attribute owners.
            raw_transcript = _build_speaker_labeled_transcript(meeting_id, meeting)

            # Pick an LLM provider. Request body wins, env var next, then env keys.
            import os as _os
            provider = request.provider or _os.environ.get("DEEP_ANALYSIS_PROVIDER")
            if not provider and _os.environ.get("GOOGLE_API_KEY"):
                provider = "gemini"
            logger.info(
                "Deep analysis for %s using provider=%s model=%s",
                meeting_id, provider or "lmstudio", request.model or "(default)",
            )
            if request.model:
                _os.environ["GEMINI_MODEL"] = request.model  # read by llm_client

            from hybrid_pipeline import run_hybrid_pipeline
            ai_output = run_hybrid_pipeline(meeting_id, raw_transcript, provider=provider)
            ai_output.pop("_clean_transcript", None)
            bb_database.update_ai_output(meeting_id, ai_output)
        except Exception as e:
            logger.exception("Deep analysis failed for %s: %s", meeting_id, e)
            bb_database.update_analysis_status(meeting_id, "failed")

    background_tasks.add_task(_run)
    return {"meeting_id": meeting_id, "status": "running"}


@app.get("/api/deep-analysis/{meeting_id}")
async def get_deep_analysis(meeting_id: str):
    meeting = bb_database.get_meeting(meeting_id)
    if not meeting:
        raise HTTPException(status_code=404, detail="Meeting not found")
    return {
        "meeting_id": meeting_id,
        "output": meeting.get("deep_analysis_json"),
        "status": meeting.get("analysis_status") or "pending",
    }


@app.get("/api/deep-analysis/{meeting_id}/status")
async def deep_analysis_status(meeting_id: str):
    meeting = bb_database.get_meeting(meeting_id)
    if not meeting:
        raise HTTPException(status_code=404, detail="Meeting not found")
    return {
        "meeting_id": meeting_id,
        "status": meeting.get("analysis_status") or "pending",
        "deep_analysis": meeting.get("deep_analysis_json"),
    }


@app.get("/api/speakers/{meeting_id}")
async def get_speakers(meeting_id: str):
    """Return pyannote diarization output + any user-applied mapping."""
    meeting = bb_database.get_meeting(meeting_id)
    if not meeting:
        raise HTTPException(status_code=404, detail="Meeting not found")
    sj = meeting.get("speakers_json")
    # speakers_json may be either the legacy per-speaker dict or the new
    # {speakers, utterances} shape from /api/diarize. Always return the
    # per-speaker dict to the frontend.
    speakers = sj.get("speakers") if isinstance(sj, dict) and "speakers" in sj else sj
    return {
        "meeting_id": meeting_id,
        "speakers": speakers,
        "mapping": meeting.get("speaker_mapping_json"),
    }


@app.post("/api/speakers/{meeting_id}/map")
async def map_speakers(meeting_id: str, request: SpeakerMappingRequest):
    """Persist the SPEAKER_XX -> real-name mapping AND rewrite Meetily's
    transcripts table using the diarized utterances so the transcript pane
    shows labeled text everywhere."""
    import json as _json
    import uuid
    meeting = bb_database.get_meeting(meeting_id)
    if not meeting:
        raise HTTPException(status_code=404, detail="Meeting not found")
    bb_database.update_speaker_mapping(meeting_id, request.mapping)

    # Regenerate Meetily's transcripts rows from our diarized utterances.
    sj = meeting.get("speakers_json")
    utterances = sj.get("utterances") if isinstance(sj, dict) else None
    rewrote = 0
    if utterances:
        def _label(raw: str) -> str:
            return request.mapping.get(raw, raw) if raw else "Unknown"

        from datetime import datetime, timezone
        base_iso = datetime.now(timezone.utc).isoformat()
        with bb_database.get_connection() as conn:
            conn.execute(
                "DELETE FROM transcripts WHERE meeting_id = ?", (meeting_id,)
            )
            for u in utterances:
                text = (u.get("text") or "").strip()
                if not text:
                    continue
                speaker = _label(u.get("speaker") or "Unknown")
                start = float(u.get("start") or 0.0)
                end = float(u.get("end") or start)
                conn.execute(
                    "INSERT INTO transcripts (id, meeting_id, transcript, timestamp, "
                    "audio_start_time, audio_end_time, duration, speaker) "
                    "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    (
                        f"transcript-{uuid.uuid4()}",
                        meeting_id,
                        text,
                        base_iso,
                        start,
                        end,
                        max(0.0, end - start),
                        speaker,
                    ),
                )
                rewrote += 1
            conn.commit()

    return {"meeting_id": meeting_id, "mapping": request.mapping, "rewrote": rewrote}


@app.on_event("shutdown")
async def shutdown_event():
    """Cleanup on API shutdown"""
    logger.info("API shutting down, cleaning up resources")
    try:
        processor.cleanup()
        logger.info("Successfully cleaned up resources")
    except Exception as e:
        logger.error(f"Error during cleanup: {str(e)}", exc_info=True)

if __name__ == "__main__":
    import multiprocessing
    multiprocessing.freeze_support()
    uvicorn.run("main:app", host="0.0.0.0", port=5167, reload=True)
