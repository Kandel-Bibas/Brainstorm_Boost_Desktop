'use client';

/**
 * DeepAnalysisView — top-level container for the Tier 2 Deep Analysis feature.
 * Decides what to render based on backend state:
 *   - pending   → "Run Deep Analysis" button (manual trigger for uploads)
 *   - running   → <DeepAnalysisStreamingPanel /> (SSE fade-in)
 *   - complete  → <DeepAnalysisPanel /> (tabbed narrative)
 *   - failed    → error state + retry
 *
 * Designed to live alongside Meetily's existing Markdown <SummaryPanel /> as a
 * separate tab in MeetingDetails.
 */

import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Loader2, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { bbApi, type DeepAnalysisOutput } from '@/lib/bb-api';
import { DeepAnalysisPanel } from './DeepAnalysisPanel';
import { DeepAnalysisStreamingPanel } from './DeepAnalysisStreamingPanel';

type Phase = 'loading' | 'pending' | 'running' | 'complete' | 'failed';

interface Props {
  meetingId: string;
  provider?: string;
  /** If true, automatically triggers analysis when status is 'pending'. */
  autoStart?: boolean;
  onQuoteClick?: (quote: string) => void;
}

export function DeepAnalysisView({
  meetingId,
  provider,
  autoStart = false,
  onQuoteClick,
}: Props) {
  const [phase, setPhase] = useState<Phase>('loading');
  const [output, setOutput] = useState<DeepAnalysisOutput | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const status = await bbApi.getDeepAnalysisStatus(meetingId);
      if (status.status === 'complete') {
        const { output: existing } = await bbApi.getDeepAnalysis(meetingId);
        setOutput(existing);
        setPhase('complete');
      } else if (status.status === 'running') {
        setPhase('running');
      } else if (status.status === 'failed') {
        setError(status.message ?? 'Deep analysis failed.');
        setPhase('failed');
      } else {
        setPhase('pending');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load status');
      setPhase('failed');
    }
  }, [meetingId]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const handleRun = useCallback(async () => {
    setError(null);
    try {
      await bbApi.triggerDeepAnalysis(meetingId, provider);
      setPhase('running');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start analysis');
      setPhase('failed');
    }
  }, [meetingId, provider]);

  useEffect(() => {
    if (autoStart && phase === 'pending') {
      handleRun();
    }
  }, [autoStart, phase, handleRun]);

  const handleComplete = useCallback(
    (out: DeepAnalysisOutput) => {
      setOutput(out);
      setPhase('complete');
    },
    []
  );

  if (phase === 'loading') {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-muted-foreground">
        <Loader2 className="size-6 animate-spin" />
        <p className="text-sm">Loading deep analysis…</p>
      </div>
    );
  }

  if (phase === 'pending') {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center">
        <div className="flex size-12 items-center justify-center rounded-full bg-primary/10">
          <Sparkles className="size-5 text-primary" />
        </div>
        <div>
          <h3 className="text-base font-semibold text-foreground">
            Deep Analysis
          </h3>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">
            Run the hybrid extraction pipeline to get structured topics, next
            steps and source-grounded details for this meeting.
          </p>
        </div>
        <Button onClick={handleRun} className="gap-1.5">
          <Sparkles className="size-4" />
          Run Deep Analysis
        </Button>
      </div>
    );
  }

  if (phase === 'running') {
    return (
      <DeepAnalysisStreamingPanel
        meetingId={meetingId}
        onComplete={handleComplete}
        onError={(msg) => {
          setError(msg);
          setPhase('failed');
        }}
      />
    );
  }

  if (phase === 'failed') {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
        <AlertCircle className="size-7 text-destructive" />
        <p className="max-w-sm text-sm text-foreground">
          {error ?? 'Something went wrong.'}
        </p>
        <Button variant="outline" onClick={handleRun}>
          Try again
        </Button>
      </div>
    );
  }

  if (output) {
    return <DeepAnalysisPanel output={output} onQuoteClick={onQuoteClick} />;
  }

  return (
    <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
      No deep analysis output available.
    </div>
  );
}
