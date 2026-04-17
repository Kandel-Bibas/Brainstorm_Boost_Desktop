'use client';
import { Card } from '@/components/ui/card';
import { QuoteBlock } from '../QuoteBlock';
import { ActionItem } from '@/lib/bb-api';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useState } from 'react';

interface Props {
  item: ActionItem;
  onJump: (quote: string, ts?: number | null) => void;
  onDepJump?: (depId: string) => void;
}

const CONF: Record<ActionItem['confidence'], string> = {
  high: 'bg-green-500/15 text-green-700 dark:text-green-300',
  medium: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  low: 'bg-gray-500/15 text-gray-700 dark:text-gray-300',
};

export function ActionItemCard({ item, onJump, onDepJump }: Props) {
  const [open, setOpen] = useState(false);
  return (
    <Card className="border-l-4 border-l-emerald-500/70 overflow-hidden">
      <button
        className="flex w-full items-start gap-3 p-4 text-left hover:bg-muted/30"
        onClick={() => setOpen((v) => !v)}
      >
        {open ? <ChevronDown className="mt-0.5 size-4 shrink-0" />
              : <ChevronRight className="mt-0.5 size-4 shrink-0" />}
        <div className="flex-1 space-y-1">
          <div className="text-sm font-medium">{item.task}</div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>{item.owner}</span>
            {item.deadline && <span>· {item.deadline}</span>}
            <span className={`rounded px-2 py-0.5 ${CONF[item.confidence]}`}>{item.confidence}</span>
            <span className="rounded bg-muted px-2 py-0.5">{item.commitment_type}</span>
          </div>
        </div>
      </button>
      {open && (
        <div className="space-y-3 border-t bg-muted/20 p-4">
          <QuoteBlock
            quote={item.source_quote}
            timestamp={item.source_timestamp}
            onJump={onJump}
          />
          <div className="text-xs text-muted-foreground">
            <span className="font-medium">Why this confidence: </span>
            {item.confidence_rationale}
          </div>
          {item.depends_on.length > 0 && (
            <div className="text-xs">
              <span className="font-medium text-muted-foreground">Depends on: </span>
              {item.depends_on.map((dep) => (
                <button
                  key={dep}
                  onClick={() => onDepJump?.(dep)}
                  className="mx-0.5 rounded bg-muted px-1.5 py-0.5 font-mono hover:bg-muted-foreground/20"
                >
                  {dep}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
