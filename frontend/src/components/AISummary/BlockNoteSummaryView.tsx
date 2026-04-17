'use client';

import {
  forwardRef,
  useImperativeHandle,
  useEffect,
  useState,
  useCallback,
} from 'react';
import { useCreateBlockNote } from '@blocknote/react';
import { BlockNoteView } from '@blocknote/shadcn';
import '@blocknote/shadcn/style.css';
import type { Block } from '@blocknote/core';
import type { Summary, SummaryDataResponse } from '@/types';

export interface BlockNoteSummaryViewRef {
  getMarkdown: () => Promise<string>;
  getBlocks: () => Block[];
  setBlocks: (blocks: Block[]) => void;
}

interface Props {
  summaryData: SummaryDataResponse | Summary | null;
  editable?: boolean;
  onChange?: (markdown: string, summaryJson: Block[]) => void;
}

function detectFormat(data: any): 'summary_json' | 'markdown' | 'legacy' | null {
  if (!data || typeof data !== 'object') return null;
  if (Array.isArray(data.summary_json)) return 'summary_json';
  if (typeof data.markdown === 'string') return 'markdown';
  if (data.key_points || data.decisions || data.Agenda || data.ActionItems) return 'legacy';
  return null;
}

function legacyToMarkdown(s: any): string {
  const lines: string[] = [];
  for (const [section, content] of Object.entries(s as Record<string, any>)) {
    lines.push(`## ${section}`);
    if (Array.isArray(content)) {
      content.forEach((c) =>
        lines.push(`- ${typeof c === 'string' ? c : JSON.stringify(c)}`),
      );
    } else if (typeof content === 'string') {
      lines.push(content);
    }
    lines.push('');
  }
  return lines.join('\n');
}

export const BlockNoteSummaryView = forwardRef<BlockNoteSummaryViewRef, Props>(
  function BlockNoteSummaryView({ summaryData, editable = true, onChange }, ref) {
    const editor = useCreateBlockNote();
    const [ready, setReady] = useState(false);

    const initialize = useCallback(async () => {
      const format = detectFormat(summaryData);
      if (format === 'summary_json' && Array.isArray((summaryData as any).summary_json)) {
        editor.replaceBlocks(editor.document, (summaryData as any).summary_json);
      } else if (format === 'markdown') {
        const md = (summaryData as any).markdown as string;
        const blocks = await editor.tryParseMarkdownToBlocks(md);
        editor.replaceBlocks(editor.document, blocks);
      } else if (format === 'legacy') {
        const md = legacyToMarkdown(summaryData);
        const blocks = await editor.tryParseMarkdownToBlocks(md);
        editor.replaceBlocks(editor.document, blocks);
      }
      setReady(true);
    }, [summaryData, editor]);

    useEffect(() => {
      initialize();
    }, [initialize]);

    useImperativeHandle(ref, () => ({
      async getMarkdown() {
        return editor.blocksToMarkdownLossy();
      },
      getBlocks() {
        return editor.document;
      },
      setBlocks(blocks) {
        editor.replaceBlocks(editor.document, blocks);
      },
    }));

    useEffect(() => {
      if (!ready || !onChange) return;
      let t: any;
      const handler = async () => {
        clearTimeout(t);
        t = setTimeout(async () => {
          const md = await editor.blocksToMarkdownLossy();
          onChange(md, editor.document);
        }, 300);
      };
      // BlockNote 0.36 onChange: editor.onChange(callback) returns an unsubscribe function
      const unsub = (editor as any).onChange?.(handler);
      return () => {
        clearTimeout(t);
        if (typeof unsub === 'function') unsub();
      };
    }, [editor, ready, onChange]);

    return <BlockNoteView editor={editor} editable={editable} theme="light" />;
  },
);

BlockNoteSummaryView.displayName = 'BlockNoteSummaryView';
