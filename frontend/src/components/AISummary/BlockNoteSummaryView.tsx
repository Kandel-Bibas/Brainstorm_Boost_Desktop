"use client";

import { useState, useEffect, useCallback, forwardRef, useImperativeHandle } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Summary, SummaryDataResponse, SummaryFormat, BlockNoteBlock } from '@/types';
import { AISummary } from './index';

// NOTE: BlockNote rich-text editor has been removed (per fork trimming).
// This component renders summaries read-only using react-markdown + remark-gfm,
// which handles GitHub-flavored markdown including tables, task lists, strikethrough,
// headings, bold, italic, code blocks, and lists. The component name/exports are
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

  // Render Markdown format as read-only HTML using react-markdown + remark-gfm.
  if (format === 'markdown') {
    const markdown = data?.markdown ?? '';
    return (
      <div className="flex flex-col w-full">
        <div className="w-full prose prose-sm max-w-none prose-table:my-2 prose-headings:mt-4 prose-headings:mb-2 prose-p:my-2 prose-ul:my-2 prose-ol:my-2 prose-th:bg-gray-100 prose-th:px-2 prose-th:py-1 prose-td:px-2 prose-td:py-1 prose-table:border prose-table:border-gray-200 prose-th:border prose-th:border-gray-200 prose-td:border prose-td:border-gray-200">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>
            {markdown}
          </ReactMarkdown>
        </div>
      </div>
    );
  }

  return null;
});

BlockNoteSummaryView.displayName = 'BlockNoteSummaryView';
