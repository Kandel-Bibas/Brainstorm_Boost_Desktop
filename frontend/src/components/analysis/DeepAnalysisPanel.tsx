'use client';

import { AlertTriangle } from 'lucide-react';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';
import { DecisionCard } from './cards/DecisionCard';
import { ActionItemCard } from './cards/ActionItemCard';
import { OpenRiskCard } from './cards/OpenRiskCard';
import type { DeepAnalysisOutput } from '@/lib/bb-api';
import { cn } from '@/lib/utils';

interface Props {
  output: DeepAnalysisOutput;
  onQuoteClick: (quote: string, ts?: number | null) => void;
  className?: string;
}

export function DeepAnalysisPanel({ output, onQuoteClick, className }: Props) {
  const {
    meeting_metadata,
    decisions = [],
    action_items = [],
    open_risks = [],
    trust_flags = [],
  } = output;

  const scrollToDep = (id: string) => {
    const el = document.querySelector<HTMLElement>(`[data-action-item-id="${id}"]`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  return (
    <div className={cn('flex h-full flex-col overflow-auto', className)}>
      {meeting_metadata && (
        <div className="border-b px-6 py-4">
          <h2 className="text-lg font-semibold">{meeting_metadata.title}</h2>
          <p className="text-xs text-muted-foreground">
            {meeting_metadata.date_mentioned && (
              <span>{meeting_metadata.date_mentioned} · </span>
            )}
            {meeting_metadata.participants.length > 0 && (
              <span>{meeting_metadata.participants.length} participants</span>
            )}
            {meeting_metadata.duration_estimate && (
              <span> · {meeting_metadata.duration_estimate}</span>
            )}
          </p>
        </div>
      )}

      {trust_flags.length > 0 && (
        <div className="mx-6 mt-4 rounded-md border border-amber-500/30 bg-amber-500/10 px-4 py-3">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-500" />
            <div className="space-y-1 text-sm text-amber-700 dark:text-amber-300">
              {trust_flags.map((f, i) => <p key={i}>{f}</p>)}
            </div>
          </div>
        </div>
      )}

      <Accordion
        type="multiple"
        defaultValue={['decisions', 'action_items', 'open_risks']}
        className="px-6 py-4"
      >
        <AccordionItem value="decisions">
          <AccordionTrigger>Decisions ({decisions.length})</AccordionTrigger>
          <AccordionContent className="space-y-3">
            {decisions.length === 0 ? (
              <p className="text-sm italic text-muted-foreground">No decisions detected.</p>
            ) : (
              decisions.map((d) => (
                <DecisionCard key={d.id} decision={d} onJump={onQuoteClick} />
              ))
            )}
          </AccordionContent>
        </AccordionItem>

        <AccordionItem value="action_items">
          <AccordionTrigger>Action Items ({action_items.length})</AccordionTrigger>
          <AccordionContent className="space-y-3">
            {action_items.length === 0 ? (
              <p className="text-sm italic text-muted-foreground">No action items detected.</p>
            ) : (
              action_items.map((a) => (
                <div key={a.id} data-action-item-id={a.id}>
                  <ActionItemCard item={a} onJump={onQuoteClick} onDepJump={scrollToDep} />
                </div>
              ))
            )}
          </AccordionContent>
        </AccordionItem>

        <AccordionItem value="open_risks">
          <AccordionTrigger>Open Risks ({open_risks.length})</AccordionTrigger>
          <AccordionContent className="space-y-3">
            {open_risks.length === 0 ? (
              <p className="text-sm italic text-muted-foreground">No open risks detected.</p>
            ) : (
              open_risks.map((r) => (
                <OpenRiskCard key={r.id} risk={r} onJump={onQuoteClick} />
              ))
            )}
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </div>
  );
}
