'use client';

import { cn } from '@/lib/utils';
import type { ChatSource } from '@/lib/bb-api';

interface ChatMessageProps {
  role: 'user' | 'assistant';
  content: string;
  sources?: ChatSource[];
  onSourceClick?: (meetingId: string) => void;
}

export function ChatMessage({
  role,
  content,
  sources,
  onSourceClick,
}: ChatMessageProps) {
  const isUser = role === 'user';

  return (
    <div className={cn('flex', isUser ? 'justify-end' : 'justify-start')}>
      <div
        className={cn(
          'max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed',
          isUser
            ? 'bg-primary text-primary-foreground'
            : 'bg-card border border-border/60 text-foreground'
        )}
      >
        <p className="whitespace-pre-wrap">{content}</p>

        {!isUser && sources && sources.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {sources.map((source, i) => (
              <button
                key={i}
                type="button"
                onClick={() => onSourceClick?.(source.meeting_id)}
                className={cn(
                  'inline-flex items-center gap-1 rounded-full border border-border/60 bg-secondary px-2.5 py-1 text-xs text-muted-foreground',
                  'transition-colors hover:border-primary/50 hover:text-foreground'
                )}
              >
                <span className="font-medium text-foreground">
                  {source.meeting_title}
                </span>
                <span className="opacity-60">·</span>
                <span>{source.item_type}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
