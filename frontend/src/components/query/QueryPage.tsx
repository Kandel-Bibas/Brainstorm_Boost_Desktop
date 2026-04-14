'use client';

/**
 * QueryPage — knowledge-graph cross-meeting semantic search.
 *
 * The source `brainstorm-boost/frontend/src/components/query/` directory was
 * empty; this is a fresh minimal implementation that wires the search flow to
 * the new /api/query route and matches Meetily's visual language.
 */

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Loader2, Search, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { bbApi, type QueryResult } from '@/lib/bb-api';
import { cn } from '@/lib/utils';

interface QueryPageProps {
  provider?: string;
}

const SUGGESTIONS = [
  'Find every mention of the Q3 roadmap',
  'What has David committed to across meetings?',
  'Open risks about the deployment',
  'Decisions related to pricing',
];

export function QueryPage({ provider }: QueryPageProps) {
  const router = useRouter();
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<string | null>(null);
  const [results, setResults] = useState<QueryResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed || loading) return;
    setLoading(true);
    setError(null);
    setAnswer(null);
    setResults([]);
    try {
      const res = await bbApi.queryMemory(trimmed, provider);
      setAnswer(res.answer);
      setResults(res.results ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Query failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex h-[calc(100vh-5rem)] flex-col gap-4 overflow-hidden rounded-2xl border border-border/60 bg-background p-6">
      <div className="flex items-center gap-3">
        <div className="flex size-9 items-center justify-center rounded-xl bg-primary/10">
          <Sparkles className="size-4 text-primary" />
        </div>
        <div>
          <h1 className="text-base font-semibold text-foreground">
            Knowledge Graph Search
          </h1>
          <p className="text-xs text-muted-foreground">
            Semantic search across every analyzed meeting.
          </p>
        </div>
      </div>

      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          run(question);
        }}
      >
        <div
          className={cn(
            'flex flex-1 items-center gap-2 rounded-xl border border-border/60 bg-secondary/40 px-3 py-2',
            'focus-within:border-primary/50 focus-within:bg-primary/5'
          )}
        >
          <Search className="size-4 text-muted-foreground" />
          <input
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask something across your meetings…"
            disabled={loading}
            className="flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none disabled:cursor-not-allowed"
          />
        </div>
        <Button type="submit" disabled={loading || !question.trim()}>
          {loading ? <Loader2 className="size-4 animate-spin" /> : 'Search'}
        </Button>
      </form>

      {!answer && results.length === 0 && !loading && !error && (
        <div className="grid gap-2 sm:grid-cols-2">
          {SUGGESTIONS.map((s) => (
            <button
              type="button"
              key={s}
              onClick={() => {
                setQuestion(s);
                run(s);
              }}
              className={cn(
                'rounded-xl border border-border/60 bg-secondary/40 px-4 py-3 text-left text-sm text-foreground',
                'transition-colors hover:border-primary/50 hover:bg-primary/5'
              )}
            >
              {s}
            </button>
          ))}
        </div>
      )}

      {error && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}

      {answer && (
        <div className="rounded-xl border border-border/60 bg-card p-4">
          <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Answer
          </h3>
          <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground">
            {answer}
          </p>
        </div>
      )}

      {results.length > 0 && (
        <div className="flex-1 min-h-0 overflow-y-auto">
          <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Sources ({results.length})
          </h3>
          <div className="space-y-2">
            {results.map((r, i) => (
              <button
                type="button"
                key={i}
                onClick={() =>
                  router.push(`/meeting-details?id=${r.meeting_id}`)
                }
                className={cn(
                  'block w-full rounded-xl border border-border/60 bg-secondary/40 p-4 text-left',
                  'transition-colors hover:border-primary/50 hover:bg-primary/5'
                )}
              >
                <div className="mb-1 flex items-center justify-between gap-2">
                  <p className="truncate text-sm font-semibold text-foreground">
                    {r.meeting_title}
                  </p>
                  <span className="shrink-0 rounded-full bg-secondary px-2 py-0.5 text-xs text-muted-foreground">
                    {r.item_type}
                  </span>
                </div>
                <p className="line-clamp-3 text-xs leading-relaxed text-muted-foreground">
                  {r.content}
                </p>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
