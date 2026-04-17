'use client';

import { ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface Props {
  quote: string | null;
  timestamp?: number | null;
  speaker?: string;
  onJump: (quote: string, timestamp?: number | null) => void;
}

function formatTs(seconds?: number | null): string {
  if (seconds == null) return '';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  return h > 0
    ? `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`
    : `${m}:${s.toString().padStart(2, '0')}`;
}

export function QuoteBlock({ quote, timestamp, speaker, onJump }: Props) {
  if (!quote) {
    return (
      <div className="text-xs italic text-muted-foreground">
        No source quote provided.
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <blockquote
        role="button"
        tabIndex={0}
        onClick={() => onJump(quote, timestamp)}
        onKeyDown={(e) => { if (e.key === 'Enter') onJump(quote, timestamp); }}
        className="cursor-pointer border-l-4 border-muted-foreground/40 bg-muted/40 px-3 py-2 text-sm hover:bg-muted/60 transition"
      >
        {(timestamp != null || speaker) && (
          <div className="mb-1 text-xs text-muted-foreground">
            {timestamp != null && <span>[{formatTs(timestamp)}]</span>}
            {speaker && <span> {speaker}:</span>}
          </div>
        )}
        <span>"{quote}"</span>
      </blockquote>
      <Button size="sm" variant="outline" onClick={() => onJump(quote, timestamp)} className="gap-1">
        Jump to transcript <ArrowRight className="size-3.5" />
      </Button>
    </div>
  );
}
