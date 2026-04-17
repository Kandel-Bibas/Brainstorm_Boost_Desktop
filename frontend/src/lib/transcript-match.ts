import Fuse from 'fuse.js';

export interface TranscriptSegmentInput {
  id: number | string;
  start: number;
  end: number;
  text: string;
  words?: Array<{ word: string; start: number; end: number }>;
}

export type MatchConfidence = 'exact' | 'fuzzy' | 'approximate' | 'none';

export interface MatchResult {
  confidence: MatchConfidence;
  segmentId: number | string | null;
  wordRange?: { startIdx: number; endIdx: number } | null;
}

const WINDOW_SECONDS = 30;

export function matchQuoteToTranscript(
  quote: string,
  segments: TranscriptSegmentInput[],
  timestampHint?: number | null,
): MatchResult {
  if (!quote.trim() || segments.length === 0) {
    return { confidence: 'none', segmentId: null };
  }

  const normalizedQuote = quote.trim();

  // Stage 1: windowed search
  if (timestampHint != null) {
    const window = segments.filter(
      (s) => Math.abs((s.start + s.end) / 2 - timestampHint) <= WINDOW_SECONDS,
    );
    if (window.length > 0) {
      const r = fuzzyFind(normalizedQuote, window);
      if (r && r.score !== undefined && r.score <= 0.3) {
        const conf: MatchConfidence = r.score <= 0.05 ? 'exact' : 'fuzzy';
        return withWordRange(conf, r.item, normalizedQuote);
      }
    }
  }

  // Stage 2: full-transcript fuzzy
  const r = fuzzyFind(normalizedQuote, segments);
  if (r && r.score !== undefined) {
    if (r.score <= 0.2) return withWordRange('fuzzy', r.item, normalizedQuote);
    if (r.score <= 0.4) return withWordRange('approximate', r.item, normalizedQuote);
  }

  return { confidence: 'none', segmentId: null };
}

function fuzzyFind(quote: string, pool: TranscriptSegmentInput[]) {
  const fuse = new Fuse(pool, {
    keys: ['text'],
    includeScore: true,
    threshold: 0.6,
    ignoreLocation: true,
  });
  const hits = fuse.search(quote);
  return hits[0];
}

function withWordRange(
  confidence: MatchConfidence,
  seg: TranscriptSegmentInput,
  quote: string,
): MatchResult {
  if (!seg.words || seg.words.length === 0) {
    return { confidence, segmentId: seg.id, wordRange: null };
  }
  const firstWord = quote.split(/\s+/)[0].toLowerCase().replace(/[^\w]/g, '');
  const quoteWords = quote.split(/\s+/).length;

  let startIdx = seg.words.findIndex(
    (w) => w.word.toLowerCase().replace(/[^\w]/g, '').includes(firstWord),
  );
  if (startIdx === -1) startIdx = 0;
  const endIdx = Math.min(startIdx + quoteWords - 1, seg.words.length - 1);

  return { confidence, segmentId: seg.id, wordRange: { startIdx, endIdx } };
}
