'use client';
import { Card } from '@/components/ui/card';
import { QuoteBlock } from '../QuoteBlock';
import { Decision } from '@/lib/bb-api';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useState } from 'react';

interface Props {
  decision: Decision;
  onJump: (quote: string, ts?: number | null) => void;
}

const CONF_COLORS: Record<Decision['confidence'], string> = {
  high: 'bg-green-500/15 text-green-700 dark:text-green-300',
  medium: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  low: 'bg-gray-500/15 text-gray-700 dark:text-gray-300',
};

export function DecisionCard({ decision, onJump }: Props) {
  const [open, setOpen] = useState(false);
  return (
    <Card className="border-l-4 border-l-blue-500/70 overflow-hidden">
      <button
        className="flex w-full items-start gap-3 p-4 text-left hover:bg-muted/30"
        onClick={() => setOpen((v) => !v)}
      >
        {open ? <ChevronDown className="mt-0.5 size-4 shrink-0" />
              : <ChevronRight className="mt-0.5 size-4 shrink-0" />}
        <div className="flex-1 space-y-1">
          <div className="text-sm font-medium">{decision.description}</div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span>Made by {decision.made_by} · ratified by {decision.ratified_by}</span>
            <span className={`rounded px-2 py-0.5 ${CONF_COLORS[decision.confidence]}`}>
              {decision.confidence}
            </span>
            <span className="rounded bg-muted px-2 py-0.5">{decision.decision_type}</span>
          </div>
        </div>
      </button>
      {open && (
        <div className="space-y-3 border-t bg-muted/20 p-4">
          <QuoteBlock
            quote={decision.source_quote}
            timestamp={decision.source_timestamp}
            onJump={onJump}
          />
          <div className="text-xs text-muted-foreground">
            <span className="font-medium">Why this confidence: </span>
            {decision.confidence_rationale}
          </div>
        </div>
      )}
    </Card>
  );
}
