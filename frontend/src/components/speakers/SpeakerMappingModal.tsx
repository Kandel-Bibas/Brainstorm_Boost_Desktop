'use client';

/**
 * SpeakerMappingModal — NEW component (spec §UI Composition).
 *
 * After pyannote diarization finishes on a recorded meeting, the backend
 * exposes the raw labels (SPEAKER_00, SPEAKER_01, …) plus 1–2 sentence
 * sample utterances. This modal lets the moderator assign real names,
 * which POST /api/speakers/{meeting_id}/map then propagates across the
 * transcript and deep-analysis output.
 *
 * Design:
 *   - Skips itself automatically when only one speaker is detected.
 *   - Each row shows the raw label, utterance count, sample texts, and
 *     an input for the real name.
 *   - "Skip" leaves labels as-is. "Apply" submits the mapping.
 */

import { useEffect, useMemo, useState } from 'react';
import { Loader2, MessageSquareQuote, UserRound } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { bbApi, type SpeakerInfo } from '@/lib/bb-api';
import { cn } from '@/lib/utils';

interface SpeakerMappingModalProps {
  meetingId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onApplied?: (mapping: Record<string, string>) => void;
}

export function SpeakerMappingModal({
  meetingId,
  open,
  onOpenChange,
  onApplied,
}: SpeakerMappingModalProps) {
  const [speakers, setSpeakers] = useState<Record<string, SpeakerInfo>>({});
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!open || !meetingId) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await bbApi.getSpeakers(meetingId);
        if (cancelled) return;
        setSpeakers(res.speakers || {});
        // Auto-close if only one speaker — no mapping needed.
        if (Object.keys(res.speakers || {}).length <= 1) {
          onOpenChange(false);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load speakers');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, meetingId, onOpenChange]);

  const orderedLabels = useMemo(
    () =>
      Object.keys(speakers).sort((a, b) => {
        // Sort by utterance count desc so loudest voice is first.
        return (
          (speakers[b]?.utterance_count ?? 0) -
          (speakers[a]?.utterance_count ?? 0)
        );
      }),
    [speakers]
  );

  const handleSubmit = async () => {
    if (!meetingId) return;
    const mapping: Record<string, string> = {};
    for (const [label, name] of Object.entries(names)) {
      const trimmed = name.trim();
      if (trimmed) mapping[label] = trimmed;
    }
    if (Object.keys(mapping).length === 0) {
      onOpenChange(false);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await bbApi.mapSpeakers(meetingId, mapping);
      onApplied?.(mapping);
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to apply mapping');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Identify speakers</DialogTitle>
          <DialogDescription>
            Diarization found multiple voices. Assign real names so the
            transcript and analysis can reference them by name.
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex items-center justify-center py-10">
            <Loader2 className="size-5 animate-spin text-muted-foreground" />
          </div>
        ) : error ? (
          <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {error}
          </div>
        ) : orderedLabels.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            No speaker labels found for this meeting.
          </p>
        ) : (
          <ScrollArea className="max-h-[50vh] pr-3">
            <div className="space-y-3">
              {orderedLabels.map((label, idx) => {
                const info = speakers[label];
                return (
                  <div
                    key={label}
                    className={cn(
                      'rounded-lg border border-border/60 bg-card p-3'
                    )}
                  >
                    <div className="mb-2 flex items-center gap-2">
                      <span
                        className={cn(
                          'flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
                          'bg-primary/10 text-primary'
                        )}
                      >
                        {idx + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-foreground">
                          {label}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {info.utterance_count} utterance
                          {info.utterance_count === 1 ? '' : 's'}
                        </p>
                      </div>
                    </div>

                    {info.sample_texts?.length > 0 && (
                      <div className="mb-3 space-y-1">
                        {info.sample_texts.slice(0, 2).map((s, i) => (
                          <div
                            key={i}
                            className="flex items-start gap-2 rounded-md bg-secondary/40 px-2 py-1.5"
                          >
                            <MessageSquareQuote className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                            <p className="text-xs italic leading-relaxed text-muted-foreground">
                              “{s}”
                            </p>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="flex items-center gap-2">
                      <UserRound className="size-3.5 text-muted-foreground" />
                      <Input
                        value={names[label] ?? ''}
                        onChange={(e) =>
                          setNames((prev) => ({
                            ...prev,
                            [label]: e.target.value,
                          }))
                        }
                        placeholder="Real name (e.g. Alice)"
                        className="h-8"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </ScrollArea>
        )}

        <DialogFooter>
          <Button
            variant="ghost"
            onClick={() => onOpenChange(false)}
            disabled={submitting}
          >
            Skip
          </Button>
          <Button onClick={handleSubmit} disabled={submitting || loading}>
            {submitting && <Loader2 className="size-4 animate-spin" />}
            Apply
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
