'use client';

/**
 * DeepAnalysisStreamingPanel — shows a creeping progress bar while the
 * backend pipeline runs. Polls /status every 3s and transitions to complete
 * when status flips. No SSE — LLMs return in 1-2 chunks so streaming adds
 * complexity without benefit.
 */

import { useEffect, useState } from 'react';
import { Loader2, Square, AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { bbApi, type DeepAnalysisOutput } from '@/lib/bb-api';
import { cn } from '@/lib/utils';

interface Props {
  meetingId: string;
  onComplete?: (output: DeepAnalysisOutput) => void;
  onError?: (message: string) => void;
  className?: string;
}

// Creeping progress: fast to 80%, then crawls to 95%, completes at 100% on success.
// Tuned so a 6-minute run lands around 90% at finish.
const CREEP_TICK_MS = 500;
const CREEP_TARGET_BEFORE_DONE = 0.95;

export function DeepAnalysisStreamingPanel({
  meetingId,
  onComplete,
  onError,
  className,
}: Props) {
  const [progress, setProgress] = useState(0.05);
  const [errored, setErrored] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let creepTimer: ReturnType<typeof setInterval> | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;

    creepTimer = setInterval(() => {
      setProgress((p) => {
        if (p >= CREEP_TARGET_BEFORE_DONE) return p;
        const gap = CREEP_TARGET_BEFORE_DONE - p;
        return p + gap * 0.015;
      });
    }, CREEP_TICK_MS);

    const stop = () => {
      if (creepTimer) { clearInterval(creepTimer); creepTimer = null; }
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    };

    const check = async () => {
      try {
        const s = await bbApi.getDeepAnalysisStatus(meetingId);
        if (cancelled) return;
        if (s.status === 'complete') {
          const { output } = await bbApi.getDeepAnalysis(meetingId);
          if (cancelled) return;
          stop();
          setProgress(1);
          setDone(true);
          if (output) setTimeout(() => onComplete?.(output), 300);
        } else if (s.status === 'failed') {
          const msg = s.message ?? 'Analysis failed';
          stop();
          setErrored(msg);
          onError?.(msg);
        }
      } catch {
        // keep polling
      }
    };

    check();
    pollTimer = setInterval(check, 3000);

    return () => {
      cancelled = true;
      stop();
    };
  }, [meetingId, onComplete, onError]);

  const handleStop = () => {
    bbApi.stopDeepAnalysis(meetingId).catch(() => {});
  };

  const pct = Math.round(progress * 100);

  return (
    <div className={cn('flex h-full flex-col items-center justify-center gap-4 px-6', className)}>
      <div className="flex size-12 items-center justify-center rounded-full bg-primary/10">
        <Loader2 className="size-5 animate-spin text-primary" />
      </div>

      <div className="text-center">
        <h3 className="text-base font-semibold text-foreground">
          {done ? 'Done' : 'Running deep analysis…'}
        </h3>
        <p className="mt-1 max-w-sm text-sm text-muted-foreground">
          {done
            ? 'Loading results…'
            : 'The pipeline is classifying utterances, extracting entities, and calling the LLM. This usually takes 1–6 minutes.'}
        </p>
      </div>

      <div className="w-full max-w-sm">
        <div className="h-2 overflow-hidden rounded-full bg-secondary">
          <div
            className="h-full rounded-full bg-primary transition-all duration-500 ease-out"
            style={{ width: `${pct}%` }}
          />
        </div>
        <div className="mt-1.5 flex items-center justify-between text-xs text-muted-foreground">
          <span>{pct}%</span>
          {!done && (
            <Button
              variant="ghost"
              size="sm"
              onClick={handleStop}
              className="h-6 gap-1 px-2 text-destructive hover:bg-destructive/10 hover:text-destructive"
            >
              <Square className="size-3" />
              Stop
            </Button>
          )}
        </div>
      </div>

      {errored && (
        <div className="flex max-w-sm items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-left text-xs text-destructive">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <span>{errored}</span>
        </div>
      )}
    </div>
  );
}
