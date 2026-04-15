'use client';

/**
 * DeepAnalysisView — manual-start Tier 2 Deep Analysis.
 *   - pending   → provider/model picker + "Start Deep Analysis" button
 *   - running   → <DeepAnalysisStreamingPanel />
 *   - complete  → <DeepAnalysisPanel />
 *   - failed    → error + retry
 */

import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Loader2, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { bbApi, type DeepAnalysisOutput } from '@/lib/bb-api';
import { DeepAnalysisPanel } from './DeepAnalysisPanel';
import { DeepAnalysisStreamingPanel } from './DeepAnalysisStreamingPanel';

type Phase = 'loading' | 'pending' | 'running' | 'complete' | 'failed';

interface Props {
  meetingId: string;
  onQuoteClick?: (quote: string) => void;
}

const PROVIDER_MODELS: Record<string, string[]> = {
  gemini: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'],
  ollama: ['qwen2.5:3b-instruct', 'llama3.2:3b', 'gemma3:1b'],
  lmstudio: ['(uses loaded model)'],
};

export function DeepAnalysisView({ meetingId, onQuoteClick }: Props) {
  const [phase, setPhase] = useState<Phase>('loading');
  const [output, setOutput] = useState<DeepAnalysisOutput | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [provider, setProvider] = useState<string>('gemini');
  const [model, setModel] = useState<string>('gemini-2.5-flash');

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

  const handleProviderChange = (p: string) => {
    setProvider(p);
    const models = PROVIDER_MODELS[p];
    if (models && models.length) setModel(models[0]);
  };

  const handleRun = useCallback(async () => {
    setError(null);
    try {
      await bbApi.triggerDeepAnalysis(meetingId, provider, model);
      setPhase('running');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start analysis');
      setPhase('failed');
    }
  }, [meetingId, provider, model]);

  const handleComplete = useCallback((out: DeepAnalysisOutput) => {
    setOutput(out);
    setPhase('complete');
  }, []);

  if (phase === 'loading') {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-muted-foreground">
        <Loader2 className="size-6 animate-spin" />
        <p className="text-sm">Loading deep analysis…</p>
      </div>
    );
  }

  if (phase === 'pending' || phase === 'failed') {
    const models = PROVIDER_MODELS[provider] ?? [];
    return (
      <div className="flex h-full flex-col items-center justify-center gap-5 px-6 text-center">
        <div className="flex size-12 items-center justify-center rounded-full bg-primary/10">
          <Sparkles className="size-5 text-primary" />
        </div>
        <div>
          <h3 className="text-base font-semibold text-foreground">
            Deep Analysis
          </h3>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">
            Runs the hybrid extraction pipeline: classifier → entity extractor →
            LLM → dedup. Produces ranked topics, next steps, and source-grounded
            details.
          </p>
        </div>

        <div className="flex w-full max-w-sm flex-col gap-3">
          <div className="flex flex-col gap-1 text-left">
            <label className="text-xs font-medium text-muted-foreground">
              Provider
            </label>
            <Select value={provider} onValueChange={handleProviderChange}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="gemini">Gemini (cloud)</SelectItem>
                <SelectItem value="ollama">Ollama (local)</SelectItem>
                <SelectItem value="lmstudio">LM Studio (local)</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-col gap-1 text-left">
            <label className="text-xs font-medium text-muted-foreground">
              Model
            </label>
            <Select value={model} onValueChange={setModel}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {models.map((m) => (
                  <SelectItem key={m} value={m}>
                    {m}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {phase === 'failed' && error && (
          <div className="flex max-w-sm items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-left text-xs text-destructive">
            <AlertCircle className="mt-0.5 size-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <Button onClick={handleRun} className="gap-1.5">
          <Sparkles className="size-4" />
          {phase === 'failed' ? 'Try again' : 'Start Deep Analysis'}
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

  if (output) {
    return <DeepAnalysisPanel output={output} onQuoteClick={onQuoteClick} />;
  }

  return (
    <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
      No deep analysis output available.
    </div>
  );
}
