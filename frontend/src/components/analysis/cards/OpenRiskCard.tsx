'use client';
import { Card } from '@/components/ui/card';
import { QuoteBlock } from '../QuoteBlock';
import { OpenRisk } from '@/lib/bb-api';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useState } from 'react';

interface Props {
  risk: OpenRisk;
  onJump: (quote: string, ts?: number | null) => void;
}

const SEV: Record<OpenRisk['severity'], string> = {
  high: 'bg-red-500/15 text-red-700 dark:text-red-300',
  medium: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  low: 'bg-gray-500/15 text-gray-700 dark:text-gray-300',
};

export function OpenRiskCard({ risk, onJump }: Props) {
  const [open, setOpen] = useState(false);
  return (
    <Card className="border-l-4 border-l-red-500/70 overflow-hidden">
      <button
        className="flex w-full items-start gap-3 p-4 text-left hover:bg-muted/30"
        onClick={() => setOpen((v) => !v)}
      >
        {open ? <ChevronDown className="mt-0.5 size-4 shrink-0" />
              : <ChevronRight className="mt-0.5 size-4 shrink-0" />}
        <div className="flex-1 space-y-1">
          <div className="text-sm font-medium">{risk.description}</div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span>Raised by {risk.raised_by}</span>
            <span className={`rounded px-2 py-0.5 ${SEV[risk.severity]}`}>{risk.severity}</span>
          </div>
        </div>
      </button>
      {open && (
        <div className="border-t bg-muted/20 p-4">
          <QuoteBlock
            quote={risk.source_quote}
            timestamp={risk.source_timestamp}
            onJump={onJump}
          />
        </div>
      )}
    </Card>
  );
}
