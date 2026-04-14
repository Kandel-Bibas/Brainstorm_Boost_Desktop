'use client';

/**
 * DeepAnalysisPanel — tabbed narrative renderer for the Tier 2 Deep Analysis
 * output. Ported from brainstorm-boost's MeetingDetail NarrativePanel and
 * restyled to Meetily's theme (semantic Tailwind tokens, Shadcn Tabs).
 *
 * Tabs:
 *   - Summary      → prose paragraph
 *   - Topics       → list of {title, summary}
 *   - Next Steps   → owner + action + description + deadline + source quote
 *   - Details      → expandable {title, content} sections
 *
 * This component is intentionally read-only; editing lives in the parent
 * view (matches Meetily's SummaryPanel split of concerns).
 */

import { useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Users,
} from 'lucide-react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';
import type { DeepAnalysisOutput } from '@/lib/bb-api';

interface DeepAnalysisPanelProps {
  output: DeepAnalysisOutput;
  onQuoteClick?: (quote: string) => void;
  className?: string;
}

export function DeepAnalysisPanel({
  output,
  onQuoteClick,
  className,
}: DeepAnalysisPanelProps) {
  const { meeting_metadata, summary, topics, next_steps, details, trust_flags } =
    output;

  return (
    <div className={cn('flex h-full flex-col', className)}>
      {meeting_metadata && (
        <MetadataHeader meta={meeting_metadata} />
      )}

      {trust_flags && trust_flags.length > 0 && (
        <div className="mx-6 mt-4 rounded-md border border-amber-500/30 bg-amber-500/10 px-4 py-3">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-500" />
            <div className="space-y-1">
              {trust_flags.map((flag, i) => (
                <p key={i} className="text-sm text-amber-700 dark:text-amber-300">
                  {flag}
                </p>
              ))}
            </div>
          </div>
        </div>
      )}

      <Tabs defaultValue="summary" className="flex-1 min-h-0 flex flex-col">
        <div className="border-b border-border/60 px-6 pt-3">
          <TabsList className="bg-transparent p-0 h-auto gap-1">
            <TabTrigger value="summary" label="Summary" />
            <TabTrigger
              value="topics"
              label="Topics"
              count={topics?.length}
            />
            <TabTrigger
              value="next-steps"
              label="Next Steps"
              count={next_steps?.length}
            />
            <TabTrigger
              value="details"
              label="Details"
              count={details?.length}
            />
          </TabsList>
        </div>

        <ScrollArea className="flex-1 min-h-0">
          <TabsContent value="summary" className="mt-0 px-6 py-6">
            {summary ? (
              <p className="text-sm leading-relaxed text-foreground whitespace-pre-wrap">
                {summary}
              </p>
            ) : (
              <EmptyState label="No summary available." />
            )}
          </TabsContent>

          <TabsContent value="topics" className="mt-0 px-6 py-6 space-y-5">
            {topics && topics.length > 0 ? (
              topics.map((topic, i) => (
                <TopicCard key={i} index={i} topic={topic} />
              ))
            ) : (
              <EmptyState label="No topics extracted." />
            )}
          </TabsContent>

          <TabsContent value="next-steps" className="mt-0 px-6 py-6 space-y-2">
            {next_steps && next_steps.length > 0 ? (
              next_steps.map((step, i) => (
                <NextStepCard
                  key={i}
                  step={step}
                  onQuoteClick={onQuoteClick}
                />
              ))
            ) : (
              <EmptyState label="No next steps identified." />
            )}
          </TabsContent>

          <TabsContent value="details" className="mt-0 px-6 py-6 space-y-3">
            {details && details.length > 0 ? (
              details.map((detail, i) => (
                <DetailSection key={i} detail={detail} />
              ))
            ) : (
              <EmptyState label="No detail sections." />
            )}
          </TabsContent>
        </ScrollArea>
      </Tabs>
    </div>
  );
}

// ---------------------------------------------------------------------------

function MetadataHeader({
  meta,
}: {
  meta: DeepAnalysisOutput['meeting_metadata'];
}) {
  const hasAny =
    meta.date_mentioned ||
    meta.duration_estimate ||
    (meta.participants && meta.participants.length > 0);
  if (!hasAny) return null;

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-border/60 px-6 py-3 text-xs text-muted-foreground">
      {meta.date_mentioned && (
        <span className="inline-flex items-center gap-1.5">
          <Calendar className="size-3.5" />
          {meta.date_mentioned}
        </span>
      )}
      {meta.duration_estimate && (
        <span className="inline-flex items-center gap-1.5">
          <Clock className="size-3.5" />
          {meta.duration_estimate}
        </span>
      )}
      {meta.participants && meta.participants.length > 0 && (
        <span className="inline-flex items-center gap-1.5">
          <Users className="size-3.5" />
          {meta.participants.join(', ')}
        </span>
      )}
    </div>
  );
}

function TabTrigger({
  value,
  label,
  count,
}: {
  value: string;
  label: string;
  count?: number;
}) {
  return (
    <TabsTrigger
      value={value}
      className={cn(
        'relative h-9 rounded-md px-3 text-sm font-medium text-muted-foreground',
        'data-[state=active]:bg-secondary data-[state=active]:text-foreground data-[state=active]:shadow-sm'
      )}
    >
      {label}
      {typeof count === 'number' && count > 0 && (
        <span className="ml-1.5 rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground">
          {count}
        </span>
      )}
    </TabsTrigger>
  );
}

function EmptyState({ label }: { label: string }) {
  return (
    <div className="py-10 text-center text-sm text-muted-foreground">
      {label}
    </div>
  );
}

function TopicCard({
  index,
  topic,
}: {
  index: number;
  topic: { title: string; summary: string };
}) {
  return (
    <div className="rounded-lg border border-border/60 bg-card p-4">
      <div className="flex items-start gap-3">
        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-medium text-primary">
          {index + 1}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold text-foreground">
            {topic.title}
          </h3>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            {topic.summary}
          </p>
        </div>
      </div>
    </div>
  );
}

function NextStepCard({
  step,
  onQuoteClick,
}: {
  step: NonNullable<DeepAnalysisOutput['next_steps']>[0];
  onQuoteClick?: (quote: string) => void;
}) {
  const [showQuote, setShowQuote] = useState(false);

  return (
    <div className="rounded-lg border border-border/60 bg-card px-4 py-3">
      <p className="text-sm text-foreground">
        <span className="font-semibold text-primary">[{step.owner}]</span>{' '}
        <span className="font-medium">{step.action_label}:</span>{' '}
        <span className="text-muted-foreground">{step.description}</span>
        {step.quote_verified === true && (
          <CheckCircle2 className="ml-1.5 inline size-3.5 text-green-500" />
        )}
        {step.quote_verified === false && step.source_quote && (
          <span className="ml-1.5 inline-block rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-400">
            unverified
          </span>
        )}
      </p>

      {step.deadline && (
        <span className="mt-1.5 inline-block rounded bg-secondary px-1.5 py-0.5 text-xs text-muted-foreground">
          Due: {step.deadline}
        </span>
      )}

      {step.source_quote && (
        <div className="mt-1.5 text-xs">
          <button
            type="button"
            onClick={() => setShowQuote((v) => !v)}
            className="inline-flex items-center gap-1 text-muted-foreground transition-colors hover:text-foreground"
          >
            {showQuote ? (
              <ChevronDown className="size-3" />
            ) : (
              <ChevronRight className="size-3" />
            )}
            <span className="italic">Source quote</span>
          </button>
          {showQuote && (
            <button
              type="button"
              onClick={() =>
                step.source_quote && onQuoteClick?.(step.source_quote)
              }
              className={cn(
                'mt-1 ml-4 block rounded px-2 py-1 text-left italic leading-relaxed text-muted-foreground',
                onQuoteClick &&
                  'cursor-pointer transition-colors hover:bg-primary/5 hover:text-primary'
              )}
            >
              &ldquo;{step.source_quote}&rdquo;
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function DetailSection({
  detail,
}: {
  detail: NonNullable<DeepAnalysisOutput['details']>[0];
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-lg border border-border/60 bg-card">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-secondary/30"
      >
        <div className="min-w-0 flex-1">
          <h4 className="truncate text-sm font-semibold text-foreground">
            {detail.title}
          </h4>
          {detail.timestamp && (
            <p className="mt-0.5 text-xs text-muted-foreground">
              {detail.timestamp}
            </p>
          )}
        </div>
        {open ? (
          <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
        ) : (
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
        )}
      </button>
      {open && (
        <div className="border-t border-border/60 px-4 py-3 text-sm leading-relaxed text-muted-foreground whitespace-pre-wrap">
          {detail.content}
        </div>
      )}
    </div>
  );
}
