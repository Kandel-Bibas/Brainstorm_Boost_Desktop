'use client';

/**
 * DeepAnalysisStreamingPanel — subscribes to the SSE progress stream from the
 * backend's /api/deep-analysis/{meeting_id}/progress endpoint and renders
 * entities as they arrive with a fade-in animation.
 *
 * Ported from brainstorm-boost's MeetingDetail streaming logic. Styling
 * retired the Mondays tokens (--bb-accent, --bb-surface, etc.) in favor of
 * Meetily's semantic Tailwind tokens (bg-card, text-primary, border-border).
 */

import { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { CheckCircle2, Loader2, Square, AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { bbApi, type DeepAnalysisOutput } from '@/lib/bb-api';
import { cn } from '@/lib/utils';

interface Props {
  meetingId: string;
  onComplete?: (output: DeepAnalysisOutput) => void;
  onError?: (message: string) => void;
  className?: string;
}

type Topic = NonNullable<DeepAnalysisOutput['topics']>[0];
type NextStep = NonNullable<DeepAnalysisOutput['next_steps']>[0];
type Detail = NonNullable<DeepAnalysisOutput['details']>[0];

const PIPELINE_STAGES = [
  { key: 'parsing', label: 'Parse' },
  { key: 'classifying', label: 'Classify' },
  { key: 'extracting_entities', label: 'Extract' },
  { key: 'analyzing', label: 'Analyze' },
  { key: 'refining', label: 'Refine' },
] as const;

export function DeepAnalysisStreamingPanel({
  meetingId,
  onComplete,
  onError,
  className,
}: Props) {
  const [topics, setTopics] = useState<Topic[]>([]);
  const [nextSteps, setNextSteps] = useState<NextStep[]>([]);
  const [details, setDetails] = useState<Detail[]>([]);
  const [concerns, setConcerns] = useState<string[]>([]);
  const [stage, setStage] = useState<string>('');
  const [progress, setProgress] = useState(0);
  const [message, setMessage] = useState('Starting analysis…');
  const [chunk, setChunk] = useState({ current: 0, total: 0 });
  const [errored, setErrored] = useState<string | null>(null);
  const esRef = useRef<EventSource | null>(null);

  useEffect(() => {
    const es = bbApi.openDeepAnalysisStream(meetingId);
    esRef.current = es;

    es.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);

        if (data.stage === 'narrative_chunk') {
          if (data.topics?.length) setTopics((prev) => [...prev, ...data.topics]);
          if (data.next_steps?.length)
            setNextSteps((prev) => [...prev, ...data.next_steps]);
          if (data.details?.length)
            setDetails((prev) => [...prev, ...data.details]);
          if (data.concerns?.length)
            setConcerns((prev) => [...prev, ...data.concerns]);
          if (typeof data.chunk === 'number' && typeof data.total_chunks === 'number') {
            setChunk({ current: data.chunk, total: data.total_chunks });
          }
        } else if (data.stage === 'final_output' && data.ai_output) {
          onComplete?.(data.ai_output);
        } else if (data.stage === 'complete' || data.stage === 'cancelled') {
          es.close();
          esRef.current = null;
          if (data.ai_output) onComplete?.(data.ai_output);
        } else if (data.stage === 'error') {
          const msg = data.message || 'Analysis failed';
          setErrored(msg);
          onError?.(msg);
          es.close();
          esRef.current = null;
        }

        if (data.message) setMessage(data.message);
        if (data.stage && typeof data.progress === 'number') {
          setStage(data.stage);
          setProgress(data.progress);
        }
      } catch {
        // ignore malformed events
      }
    };

    es.onerror = () => {
      // SSE can hiccup during a long-running stream; don't hard-fail.
      es.close();
      esRef.current = null;
    };

    // Polling fallback: SSE /progress may return 404 for the thin deep-analysis
    // route; poll /status every 3s so the UI doesn't get stuck if the pipeline
    // finishes without ever sending a 'complete' SSE event.
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    pollTimer = setInterval(async () => {
      try {
        const s = await bbApi.getDeepAnalysisStatus(meetingId);
        if (s.status === 'complete') {
          const { output } = await bbApi.getDeepAnalysis(meetingId);
          if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
          es.close();
          esRef.current = null;
          if (output) onComplete?.(output);
        } else if (s.status === 'failed') {
          const msg = s.message ?? 'Analysis failed';
          if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
          es.close();
          esRef.current = null;
          setErrored(msg);
          onError?.(msg);
        }
      } catch {
        // transient; keep polling
      }
    }, 3000);

    return () => {
      es.close();
      esRef.current = null;
      if (pollTimer) clearInterval(pollTimer);
    };
  }, [meetingId, onComplete, onError]);

  const handleStop = () => {
    bbApi.stopDeepAnalysis(meetingId).catch(() => {});
  };

  return (
    <div className={cn('flex flex-col gap-4 p-6', className)}>
      <PipelineSteps
        stage={stage}
        progress={progress}
        chunk={chunk}
        message={message}
        onStop={handleStop}
      />

      {errored && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-4 py-3">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" />
            <p className="text-sm text-destructive">{errored}</p>
          </div>
        </div>
      )}

      {concerns.length > 0 && (
        <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-4 py-3">
          <div className="space-y-1">
            {concerns.map((c, i) => (
              <motion.p
                key={i}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.25 }}
                className="text-sm text-amber-700 dark:text-amber-300"
              >
                {c}
              </motion.p>
            ))}
          </div>
        </div>
      )}

      {topics.length > 0 && (
        <StreamSection title="Topics">
          <AnimatePresence initial={false}>
            {topics.map((t, i) => (
              <FadeIn key={`t-${i}`}>
                <div className="rounded-lg border border-border/60 bg-card p-3">
                  <h4 className="text-sm font-semibold text-foreground">
                    {t.title}
                  </h4>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {t.summary}
                  </p>
                </div>
              </FadeIn>
            ))}
          </AnimatePresence>
        </StreamSection>
      )}

      {nextSteps.length > 0 && (
        <StreamSection title={`Next Steps (${nextSteps.length})`}>
          <AnimatePresence initial={false}>
            {nextSteps.map((s, i) => (
              <FadeIn key={`s-${i}`}>
                <div className="rounded-lg border border-border/60 bg-card px-3 py-2">
                  <p className="text-sm text-foreground">
                    <span className="font-semibold text-primary">
                      [{s.owner}]
                    </span>{' '}
                    <span className="font-medium">{s.action_label}:</span>{' '}
                    <span className="text-muted-foreground">
                      {s.description}
                    </span>
                    {s.quote_verified && (
                      <CheckCircle2 className="ml-1 inline size-3.5 text-green-500" />
                    )}
                  </p>
                </div>
              </FadeIn>
            ))}
          </AnimatePresence>
        </StreamSection>
      )}

      {details.length > 0 && (
        <StreamSection title="Details">
          <AnimatePresence initial={false}>
            {details.map((d, i) => (
              <FadeIn key={`d-${i}`}>
                <div className="rounded-lg border border-border/60 bg-card p-3">
                  <h4 className="text-sm font-semibold text-foreground">
                    {d.title}
                  </h4>
                  <p className="mt-1 text-sm text-muted-foreground line-clamp-3">
                    {d.content}
                  </p>
                </div>
              </FadeIn>
            ))}
          </AnimatePresence>
        </StreamSection>
      )}

      {topics.length === 0 && nextSteps.length === 0 && !errored && (
        <div className="flex flex-col items-center justify-center py-10 text-center">
          <Loader2 className="size-6 animate-spin text-primary" />
          <p className="mt-3 text-sm text-muted-foreground">
            Waiting for first results…
          </p>
        </div>
      )}
    </div>
  );
}

function StreamSection({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section>
      <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {title}
      </h3>
      <div className="space-y-2">{children}</div>
    </section>
  );
}

function FadeIn({ children }: { children: React.ReactNode }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.3, ease: 'easeOut' }}
    >
      {children}
    </motion.div>
  );
}

function PipelineSteps({
  stage,
  progress,
  chunk,
  message,
  onStop,
}: {
  stage: string;
  progress: number;
  chunk: { current: number; total: number };
  message: string;
  onStop: () => void;
}) {
  const currentIdx = PIPELINE_STAGES.findIndex((s) => s.key === stage);
  const isComplete = stage === 'complete';

  return (
    <div className="rounded-lg border border-border/60 bg-card px-4 py-3">
      <div className="mb-2 flex items-center gap-1">
        {PIPELINE_STAGES.map((s, i) => {
          const done = i < currentIdx || isComplete;
          const current = i === currentIdx && !isComplete;
          return (
            <div key={s.key} className="flex items-center gap-1">
              {i > 0 && (
                <div
                  className={cn(
                    'h-px w-3',
                    done ? 'bg-primary' : 'bg-border'
                  )}
                />
              )}
              <div
                className={cn(
                  'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium transition-all',
                  done && 'bg-primary/15 text-primary',
                  current && 'bg-primary/25 text-primary ring-1 ring-primary/40',
                  !done && !current && 'bg-secondary text-muted-foreground'
                )}
              >
                {done ? (
                  <CheckCircle2 className="size-2.5" />
                ) : current ? (
                  <Loader2 className="size-2.5 animate-spin" />
                ) : null}
                {s.label}
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="truncate">{message}</span>
        <div className="flex shrink-0 items-center gap-2">
          {chunk.total > 0 && stage === 'analyzing' && (
            <span>
              Chunk {chunk.current}/{chunk.total}
            </span>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={onStop}
            className="h-6 gap-1 px-2 text-destructive hover:bg-destructive/10 hover:text-destructive"
          >
            <Square className="size-3" />
            Stop
          </Button>
        </div>
      </div>

      <div className="mt-2 h-1 overflow-hidden rounded-full bg-secondary">
        <div
          className="h-full rounded-full bg-primary transition-all duration-500"
          style={{ width: `${Math.max(0, Math.min(1, progress)) * 100}%` }}
        />
      </div>
    </div>
  );
}
