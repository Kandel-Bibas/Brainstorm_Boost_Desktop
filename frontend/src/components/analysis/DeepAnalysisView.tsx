'use client';

/**
 * DeepAnalysisView — two-step flow:
 *   Step 1: Identify speakers (pyannote diarization) + map SPEAKER_XX to names
 *   Step 2: Run deep analysis with a speaker-labeled transcript
 *
 * States:
 *   loading  → fetching meeting status
 *   step1    → diarize + map names (skipped if no audio)
 *   step2    → pick provider/model + start
 *   running  → creeping progress bar
 *   complete → render <DeepAnalysisPanel />
 *   failed   → error + retry
 */

import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  Loader2,
  Sparkles,
  UserRound,
  Users,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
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

type Phase =
  | 'loading'
  | 'step1'
  | 'diarizing'
  | 'step2'
  | 'running'
  | 'complete'
  | 'failed';

interface Props {
  meetingId: string;
  onQuoteClick?: (quote: string, ts?: number | null) => void;
}

const PROVIDER_MODELS: Record<string, string[]> = {
  gemini: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'],
  ollama: ['qwen2.5:3b-instruct', 'llama3.2:3b', 'gemma3:1b'],
  lmstudio: ['(uses loaded model)'],
};

type SpeakerMap = Record<
  string,
  { utterance_count: number; sample_texts: string[] }
>;

export function DeepAnalysisView({ meetingId, onQuoteClick }: Props) {
  const [phase, setPhase] = useState<Phase>('loading');
  const [output, setOutput] = useState<DeepAnalysisOutput | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hasAudio, setHasAudio] = useState(false);
  const [speakers, setSpeakers] = useState<SpeakerMap | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [numSpeakers, setNumSpeakers] = useState<string>('');
  const [diarProvider, setDiarProvider] = useState<'local' | 'assemblyai'>('local');
  const [provider, setProvider] = useState<string>('gemini');
  const [model, setModel] = useState<string>('gemini-2.5-flash');

  const refresh = useCallback(async () => {
    try {
      const status = await bbApi.getDiarizeStatus(meetingId);
      setHasAudio(status.has_audio);
      setSpeakers(status.speakers ?? null);
      if (status.mapping) setNames(status.mapping);

      if (status.status === 'complete') {
        const { output: existing } = await bbApi.getDeepAnalysis(meetingId);
        setOutput(existing);
        setPhase('complete');
      } else if (status.status === 'running') {
        setPhase('running');
      } else if (status.status === 'diarizing') {
        setPhase('diarizing');
      } else if (status.status === 'failed') {
        setError('Deep analysis failed.');
        setPhase('failed');
      } else if (status.status === 'diarize_failed') {
        setError(
          status.error ??
            'Speaker identification failed. Check your provider API key or try the other provider.'
        );
        setPhase('step1');
      } else if (status.status === 'diarized' || status.speakers) {
        setPhase('step2');
      } else {
        setPhase('step1');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load status');
      setPhase('failed');
    }
  }, [meetingId]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Poll while diarizing
  useEffect(() => {
    if (phase !== 'diarizing') return;
    const t = setInterval(refresh, 3000);
    return () => clearInterval(t);
  }, [phase, refresh]);

  const handleDiarize = useCallback(async () => {
    setError(null);
    try {
      const n = parseInt(numSpeakers, 10);
      const opts: Parameters<typeof bbApi.triggerDiarize>[1] = {
        provider: diarProvider,
      };
      if (Number.isFinite(n) && n > 0) opts.num_speakers = n;
      await bbApi.triggerDiarize(meetingId, opts);
      setPhase('diarizing');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start diarization');
    }
  }, [meetingId, numSpeakers, diarProvider]);

  const [saving, setSaving] = useState(false);
  const handleSaveNames = useCallback(async () => {
    const mapping = Object.fromEntries(
      Object.entries(names).filter(([, v]) => v.trim().length > 0)
    );
    if (Object.keys(mapping).length === 0) {
      setPhase('step2');
      return;
    }
    setSaving(true);
    try {
      await bbApi.mapSpeakers(meetingId, mapping);
      // Rewriting the transcripts table changes what the left panel shows;
      // hard reload is the cleanest way to pick that up since transcript
      // state lives in multiple hooks/contexts.
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save names');
      setSaving(false);
    }
  }, [meetingId, names]);

  const handleSkipDiarize = () => setPhase('step2');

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
        <p className="text-sm">Loading…</p>
      </div>
    );
  }

  if (phase === 'step1') {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-5 px-6 text-center">
        <div className="flex size-12 items-center justify-center rounded-full bg-primary/10">
          <Users className="size-5 text-primary" />
        </div>
        <div>
          <h3 className="text-base font-semibold text-foreground">
            Step 1 — Identify speakers
          </h3>
          <p className="mt-1 max-w-md text-sm text-muted-foreground">
            {hasAudio
              ? 'Run pyannote speaker diarization on the recording. Usually takes 30–90 seconds. After it finishes, you\'ll assign names to each speaker.'
              : 'No audio file is attached to this meeting (uploaded transcript). You can skip diarization and run deep analysis directly.'}
          </p>
        </div>

        {hasAudio && (
          <div className="flex w-full max-w-xs flex-col gap-3 text-left">
            <div className="flex flex-col gap-1">
              <label className="text-xs font-medium text-muted-foreground">
                Diarization provider
              </label>
              <Select
                value={diarProvider}
                onValueChange={(v) => setDiarProvider(v as 'local' | 'assemblyai')}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="local">
                    Local · pyannote (on-device, private)
                  </SelectItem>
                  <SelectItem value="assemblyai">
                    Cloud · AssemblyAI Universal-3 (audio uploaded)
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            {diarProvider === 'local' && (
              <div className="flex flex-col gap-1">
                <label className="text-xs font-medium text-muted-foreground">
                  Expected number of speakers (optional, improves accuracy)
                </label>
                <Input
                  type="number"
                  min={1}
                  max={20}
                  placeholder="e.g. 5"
                  value={numSpeakers}
                  onChange={(e) => setNumSpeakers(e.target.value)}
                  className="h-9"
                />
              </div>
            )}
          </div>
        )}

        {error && (
          <div className="flex max-w-sm items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-left text-xs text-destructive">
            <AlertCircle className="mt-0.5 size-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex gap-2">
          {hasAudio && (
            <Button onClick={handleDiarize} className="gap-1.5">
              <Users className="size-4" />
              Identify speakers
            </Button>
          )}
          <Button variant="outline" onClick={handleSkipDiarize}>
            Skip
          </Button>
        </div>
      </div>
    );
  }

  if (phase === 'diarizing') {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center">
        <div className="flex size-12 items-center justify-center rounded-full bg-primary/10">
          <Loader2 className="size-5 animate-spin text-primary" />
        </div>
        <h3 className="text-base font-semibold text-foreground">
          Identifying speakers…
        </h3>
        <p className="max-w-md text-sm text-muted-foreground">
          Running pyannote on the audio. This usually takes 30–90 seconds for a
          short meeting.
        </p>
      </div>
    );
  }

  if (phase === 'step2') {
    const models = PROVIDER_MODELS[provider] ?? [];
    const speakerList = speakers ? Object.entries(speakers) : [];
    return (
      <div className="flex h-full flex-col gap-5 overflow-auto px-6 py-8">
        {speakerList.length > 0 && (
          <section className="mx-auto w-full max-w-lg">
            <div className="mb-3 flex items-center gap-2">
              <Users className="size-4 text-primary" />
              <h3 className="text-sm font-semibold text-foreground">
                Speakers detected
              </h3>
              <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
                {speakerList.length}
              </span>
            </div>
            <div className="space-y-2">
              {speakerList
                .sort(([, a], [, b]) => b.utterance_count - a.utterance_count)
                .map(([label, info]) => (
                  <div
                    key={label}
                    className="rounded-lg border border-border/60 bg-card p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs font-medium text-muted-foreground">
                        {label}{' '}
                        <span className="text-[10px]">
                          · {info.utterance_count} utterances
                        </span>
                      </div>
                    </div>
                    {(info.sample_texts ?? []).slice(0, 2).map((s, i) => (
                      <p
                        key={i}
                        className="mt-1 text-xs italic text-muted-foreground"
                      >
                        &ldquo;{s.slice(0, 140)}{s.length > 140 ? '…' : ''}&rdquo;
                      </p>
                    ))}
                    <div className="mt-2 flex items-center gap-2">
                      <UserRound className="size-3.5 text-muted-foreground" />
                      <Input
                        placeholder="Assign name (optional)"
                        value={names[label] ?? ''}
                        onChange={(e) =>
                          setNames({ ...names, [label]: e.target.value })
                        }
                        className="h-8 text-sm"
                      />
                    </div>
                  </div>
                ))}
            </div>
            <div className="mt-2 flex items-center justify-end gap-2">
              {hasAudio && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setPhase('step1')}
                  className="gap-1.5 text-xs text-muted-foreground"
                >
                  Re-identify speakers
                </Button>
              )}
              <Button
                size="sm"
                onClick={handleSaveNames}
                disabled={saving}
                className="gap-1.5 text-xs"
              >
                {saving ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Check className="size-3.5" />
                )}
                {saving ? 'Saving…' : 'Save names & apply to transcript'}
              </Button>
            </div>
          </section>
        )}

        <section className="mx-auto flex w-full max-w-lg flex-col items-center gap-4 rounded-lg border border-border/60 bg-card/50 p-6 text-center">
          <div className="flex size-10 items-center justify-center rounded-full bg-primary/10">
            <Sparkles className="size-4 text-primary" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-foreground">
              Step 2 — Deep Analysis
            </h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Runs classifier → entity extractor → LLM to produce topics, next
              steps, and source-grounded details.
            </p>
          </div>

          <div className="flex w-full flex-col gap-3">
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

          {error && (
            <div className="flex w-full items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-left text-xs text-destructive">
              <AlertCircle className="mt-0.5 size-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <Button onClick={handleRun} className="gap-1.5">
            <Sparkles className="size-4" />
            Start Deep Analysis
          </Button>
        </section>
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
        <Button variant="outline" onClick={() => setPhase('step2')}>
          Try again
        </Button>
      </div>
    );
  }

  if (output) {
    return <DeepAnalysisPanel output={output} onQuoteClick={onQuoteClick ?? (() => {})} />;
  }

  return (
    <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
      No deep analysis output available.
    </div>
  );
}
