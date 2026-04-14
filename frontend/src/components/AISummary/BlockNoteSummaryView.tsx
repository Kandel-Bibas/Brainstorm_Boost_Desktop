"use client";

import { useState, useEffect, useCallback, forwardRef, useImperativeHandle } from 'react';
import { Summary, SummaryDataResponse, SummaryFormat, BlockNoteBlock } from '@/types';
import { AISummary } from './index';

// NOTE: BlockNote rich-text editor has been removed (per fork trimming).
// This component now renders summaries read-only as Markdown (HTML) or falls
// back to the legacy AISummary block view. The component name/exports are
// preserved to avoid churn in callers; "BlockNote" is a historical name only.

interface BlockNoteSummaryViewProps {
  summaryData: SummaryDataResponse | Summary | null;
  onSave?: (data: { markdown?: string; summary_json?: BlockNoteBlock[] }) => void;
  onSummaryChange?: (summary: Summary) => void;
  status?: 'idle' | 'processing' | 'summarizing' | 'regenerating' | 'completed' | 'error';
  error?: string | null;
  onRegenerateSummary?: () => void;
  meeting?: {
    id: string;
    title: string;
    created_at: string;
  };
  onDirtyChange?: (isDirty: boolean) => void;
}

export interface BlockNoteSummaryViewRef {
  saveSummary: () => Promise<void>;
  getMarkdown: () => Promise<string>;
  isDirty: boolean;
}

// Format detection helper
function detectSummaryFormat(data: any): { format: SummaryFormat; data: any } {
  if (!data) {
    return { format: 'legacy', data: null };
  }

  // Priority 1: BlockNote format (has summary_json) — we no longer render this
  // via a rich-text editor; treat as markdown if we can derive it, otherwise
  // fall back to legacy.
  if (data.summary_json && Array.isArray(data.summary_json)) {
    if (data.markdown && typeof data.markdown === 'string') {
      return { format: 'markdown', data };
    }
    return { format: 'legacy', data };
  }

  // Priority 2: Markdown format
  if (data.markdown && typeof data.markdown === 'string') {
    return { format: 'markdown', data };
  }

  // Priority 3: Legacy JSON
  const hasLegacyStructure = data.MeetingName || Object.keys(data).some(key =>
    typeof data[key] === 'object' && data[key]?.title && data[key]?.blocks
  );

  if (hasLegacyStructure) {
    return { format: 'legacy', data };
  }

  return { format: 'legacy', data: null };
}

// Minimal, safe-ish Markdown → HTML renderer.
// Handles headings, bullet lists, ordered lists, bold/italic/code, and paragraphs.
// Escapes raw HTML to avoid injection from model output.
function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function renderInline(s: string): string {
  return escapeHtml(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
}

function markdownToHtml(md: string): string {
  const lines = md.split('\n');
  const out: string[] = [];
  let inUl = false;
  let inOl = false;
  const closeLists = () => {
    if (inUl) { out.push('</ul>'); inUl = false; }
    if (inOl) { out.push('</ol>'); inOl = false; }
  };

  for (const raw of lines) {
    const line = raw.trimEnd();
    if (!line.trim()) { closeLists(); continue; }

    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      closeLists();
      const level = h[1].length;
      out.push(`<h${level}>${renderInline(h[2])}</h${level}>`);
      continue;
    }

    if (/^[-*]\s+/.test(line)) {
      if (!inUl) { closeLists(); out.push('<ul>'); inUl = true; }
      out.push(`<li>${renderInline(line.replace(/^[-*]\s+/, ''))}</li>`);
      continue;
    }

    if (/^\d+\.\s+/.test(line)) {
      if (!inOl) { closeLists(); out.push('<ol>'); inOl = true; }
      out.push(`<li>${renderInline(line.replace(/^\d+\.\s+/, ''))}</li>`);
      continue;
    }

    closeLists();
    out.push(`<p>${renderInline(line)}</p>`);
  }
  closeLists();
  return out.join('\n');
}

export const BlockNoteSummaryView = forwardRef<BlockNoteSummaryViewRef, BlockNoteSummaryViewProps>(({
  summaryData,
  onSave,
  onSummaryChange,
  status = 'idle',
  error = null,
  onRegenerateSummary,
  meeting,
  onDirtyChange,
}, ref) => {
  const { format, data } = detectSummaryFormat(summaryData);
  const [isDirty] = useState(false);

  // Notify parent of dirty state (always false now — read-only rendering).
  useEffect(() => {
    onDirtyChange?.(false);
  }, [onDirtyChange]);

  const getMarkdown = useCallback(async (): Promise<string> => {
    if (format === 'markdown' && data?.markdown) return data.markdown;
    if (data?.markdown && typeof data.markdown === 'string') return data.markdown;
    return '';
  }, [format, data]);

  useImperativeHandle(ref, () => ({
    saveSummary: async () => { /* no-op: editor removed */ },
    getMarkdown,
    isDirty,
  }), [getMarkdown, isDirty]);

  // Suppress unused-var warnings for props we still accept for API compatibility.
  void onSave; void onSummaryChange; void onRegenerateSummary; void meeting;

  // Render legacy format via existing AISummary component (still interactive).
  if (format === 'legacy') {
    return (
      <AISummary
        summary={summaryData as Summary}
        status={status}
        error={error}
        onSummaryChange={onSummaryChange || (() => { })}
        onRegenerateSummary={onRegenerateSummary || (() => { })}
        meeting={meeting}
      />
    );
  }

  // Render Markdown format as read-only HTML.
  if (format === 'markdown') {
    const html = markdownToHtml(data?.markdown ?? '');
    return (
      <div className="flex flex-col w-full">
        <div
          className="w-full prose prose-sm max-w-none"
          dangerouslySetInnerHTML={{ __html: html }}
        />
      </div>
    );
  }

  return null;
});

BlockNoteSummaryView.displayName = 'BlockNoteSummaryView';
