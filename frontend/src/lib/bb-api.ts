/**
 * Brainstorm Boost API client — wraps the deep-analysis / chat / query / speakers
 * endpoints added to Meetily's FastAPI backend in Stage 2.
 *
 * Base URL mirrors the Meetily backend (configurable via NEXT_PUBLIC_BB_API_BASE
 * but defaults to localhost:5167 which is the Meetily backend port).
 */

const BASE =
  (typeof process !== 'undefined' && (process as any).env?.NEXT_PUBLIC_BB_API_BASE) ||
  'http://localhost:5167';

export interface Decision {
  id: string;
  description: string;
  decision_type: 'explicit' | 'emergent';
  made_by: string;
  ratified_by: string;
  confidence: 'high' | 'medium' | 'low';
  confidence_rationale: string;
  source_quote: string | null;
  source_timestamp?: number | null;
}

export interface ActionItem {
  id: string;
  task: string;
  owner: string;
  deadline: string | null;
  commitment_type: 'volunteered' | 'assigned' | 'coordination';
  depends_on: string[];
  confidence: 'high' | 'medium' | 'low';
  confidence_rationale: string;
  source_quote: string | null;
  source_timestamp?: number | null;
}

export interface OpenRisk {
  id: string;
  description: string;
  raised_by: string;
  severity: 'high' | 'medium' | 'low';
  source_quote: string | null;
  source_timestamp?: number | null;
}

export interface DeepAnalysisOutput {
  meeting_metadata: {
    title: string;
    date_mentioned: string | null;
    participants: string[];
    duration_estimate: string | null;
  };
  decisions: Decision[];
  action_items: ActionItem[];
  open_risks: OpenRisk[];
  state_of_direction?: string;
  trust_flags: string[];

  // Legacy fields — kept readable so old analyses still render.
  summary?: string;
  topics?: Array<{ title: string; summary: string }>;
  next_steps?: unknown[];
  details?: unknown[];
}

export interface DeepAnalysisStatus {
  status: 'pending' | 'running' | 'complete' | 'failed';
  progress?: number;
  stage?: string;
  message?: string;
}

export interface SpeakerInfo {
  utterance_count: number;
  sample_texts: string[];
}

export interface ChatSource {
  meeting_id: string;
  meeting_title: string;
  content: string;
  item_type: string;
}

export interface ChatResponse {
  session_id: string;
  response: string;
  sources: ChatSource[];
}

export interface QueryResult {
  meeting_id: string;
  meeting_title: string;
  content: string;
  item_type: string;
  score?: number;
}

async function jsonRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = await res.json();
      detail = body?.detail ?? detail;
    } catch {
      // ignore
    }
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

export const bbApi = {
  // ---- Deep Analysis (Tier 2) ----
  triggerDiarize(
    meetingId: string,
    opts?: {
      provider?: 'local' | 'assemblyai';
      num_speakers?: number;
      min_speakers?: number;
      max_speakers?: number;
    },
  ) {
    return jsonRequest<{ meeting_id: string; status: string }>(
      `${BASE}/api/diarize/${meetingId}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(opts ?? {}),
      }
    );
  },

  getDiarizeStatus(meetingId: string) {
    return jsonRequest<{
      meeting_id: string;
      status: string;
      has_audio: boolean;
      speakers: Record<string, { utterance_count: number; sample_texts: string[] }> | null;
      mapping: Record<string, string> | null;
      error?: string | null;
    }>(`${BASE}/api/diarize/${meetingId}/status`);
  },

  triggerDeepAnalysis(meetingId: string, provider?: string, model?: string) {
    return jsonRequest<{ meeting_id: string; status: string }>(
      `${BASE}/api/deep-analysis/${meetingId}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: provider ?? null, model: model ?? null }),
      }
    );
  },

  getDeepAnalysisStatus(meetingId: string) {
    return jsonRequest<DeepAnalysisStatus>(
      `${BASE}/api/deep-analysis/${meetingId}/status`
    );
  },

  getDeepAnalysis(meetingId: string) {
    return jsonRequest<{ meeting_id: string; output: DeepAnalysisOutput | null }>(
      `${BASE}/api/deep-analysis/${meetingId}`
    );
  },

  stopDeepAnalysis(meetingId: string) {
    return jsonRequest<{ meeting_id: string; cancelled: boolean }>(
      `${BASE}/api/deep-analysis/${meetingId}/stop`,
      { method: 'POST' }
    );
  },

  /**
   * Open a Server-Sent Events stream for live deep-analysis progress.
   * Caller is responsible for closing the returned EventSource.
   */
  openDeepAnalysisStream(meetingId: string): EventSource {
    return new EventSource(`${BASE}/api/deep-analysis/${meetingId}/progress`);
  },

  // ---- Speakers ----
  getSpeakers(meetingId: string) {
    return jsonRequest<{
      meeting_id: string;
      speakers: Record<string, SpeakerInfo>;
    }>(`${BASE}/api/speakers/${meetingId}`);
  },

  mapSpeakers(meetingId: string, mapping: Record<string, string>) {
    return jsonRequest<{ meeting_id: string; applied: number }>(
      `${BASE}/api/speakers/${meetingId}/map`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mapping }),
      }
    );
  },

  // ---- Chat ----
  sendChatMessage(
    message: string,
    sessionId?: string | null,
    contextMeetingId?: string | null,
    provider?: string | null,
    model?: string | null,
    meetingId?: string | null
  ) {
    return jsonRequest<ChatResponse>(`${BASE}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message,
        session_id: sessionId ?? null,
        context_meeting_id: contextMeetingId ?? null,
        provider: provider ?? null,
        model: model ?? null,
        meeting_id: meetingId ?? null,
      }),
    });
  },

  // ---- Query (cross-meeting knowledge graph search) ----
  queryMemory(question: string, provider?: string | null) {
    return jsonRequest<{
      answer: string;
      results: QueryResult[];
    }>(`${BASE}/api/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question, provider: provider ?? null }),
    });
  },
};

export type BbApi = typeof bbApi;
