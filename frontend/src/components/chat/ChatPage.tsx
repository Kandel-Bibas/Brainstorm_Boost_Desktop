'use client';

/**
 * ChatPage — full-page chat view with suggested prompts and a source-context
 * sidebar. Ported from brainstorm-boost and reworked for Next.js routing +
 * Meetily semantic tokens.
 */

import { useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { FileText, MessageCircle, Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { bbApi, type ChatSource } from '@/lib/bb-api';
import { ChatMessage } from './ChatMessage';
import { cn } from '@/lib/utils';
import { useConfig } from '@/contexts/ConfigContext';

interface ChatPageProps {
  provider?: string;
}

interface Message {
  role: 'user' | 'assistant';
  content: string;
  sources?: ChatSource[];
}

const SUGGESTED_PROMPTS = [
  'What action items are still open?',
  'Summarize the last meeting',
  'Who has the most open tasks?',
  'What decisions were made recently?',
  'Compare discussions across meetings',
];

const PROVIDER_OPTIONS: Array<{ value: string; label: string; defaultModel: string }> = [
  { value: 'gemini', label: 'Gemini', defaultModel: 'gemini-2.5-flash' },
  { value: 'claude', label: 'Claude', defaultModel: 'claude-sonnet-4-5-20250929' },
  { value: 'openai', label: 'OpenAI', defaultModel: 'gpt-4o-mini' },
  { value: 'groq', label: 'Groq', defaultModel: 'llama-3.3-70b-versatile' },
  { value: 'openrouter', label: 'OpenRouter', defaultModel: 'openai/gpt-4o-mini' },
  { value: 'ollama', label: 'Ollama', defaultModel: 'llama3.2:latest' },
];

export function ChatPage({ provider: providerProp }: ChatPageProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlMeetingId = searchParams?.get('meeting_id') ?? searchParams?.get('meeting') ?? null;

  const config = useConfig();
  const savedProvider = config?.modelConfig?.provider;
  const savedModel = config?.modelConfig?.model;

  // Initialize selected provider/model from: prop > saved config > Gemini default
  const initialProvider =
    providerProp ||
    (savedProvider && PROVIDER_OPTIONS.find((p) => p.value === savedProvider)
      ? savedProvider
      : 'gemini');
  const initialModel =
    (providerProp ? undefined : savedModel) ||
    PROVIDER_OPTIONS.find((p) => p.value === initialProvider)?.defaultModel ||
    'gemini-2.5-flash';

  const [selectedProvider, setSelectedProvider] = useState<string>(initialProvider);
  const [selectedModel, setSelectedModel] = useState<string>(initialModel);
  const [scope, setScope] = useState<'all' | 'meeting'>(urlMeetingId ? 'meeting' : 'all');

  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [sessionId, setSessionId] = useState<string | undefined>(undefined);
  const [latestSources, setLatestSources] = useState<ChatSource[]>([]);
  const endRef = useRef<HTMLDivElement>(null);

  const scopedMeetingId = scope === 'meeting' ? urlMeetingId : null;

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const navigateToMeeting = (id: string) => {
    router.push(`/meeting-details?id=${id}`);
  };

  const sendMessage = async (text: string) => {
    if (!text.trim() || loading) return;
    const userMsg: Message = { role: 'user', content: text.trim() };
    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setLoading(true);
    try {
      const result = await bbApi.sendChatMessage(
        text.trim(),
        sessionId,
        scopedMeetingId,
        selectedProvider,
        selectedModel,
        scopedMeetingId
      );
      setSessionId(result.session_id);
      setLatestSources(result.sources ?? []);
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: result.response,
          sources: result.sources,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content:
            err instanceof Error
              ? err.message
              : 'Something went wrong. Please try again.',
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage(input);
    }
  };

  return (
    <div className="flex h-[calc(100vh-5rem)] gap-0 overflow-hidden rounded-2xl border border-border/60 bg-background">
      {/* Left: Conversation */}
      <div className="flex w-[60%] flex-col border-r border-border/60">
        <div className="flex items-center gap-3 border-b border-border/60 px-6 py-3">
          <div className="flex size-8 items-center justify-center rounded-xl bg-primary/10">
            <MessageCircle className="size-4 text-primary" />
          </div>
          <div className="flex-1">
            <h2 className="text-sm font-semibold text-foreground">Chat</h2>
          </div>
          <div className="flex items-center gap-2">
            <Select
              value={selectedProvider}
              onValueChange={(value) => {
                setSelectedProvider(value);
                const opt = PROVIDER_OPTIONS.find((p) => p.value === value);
                if (opt) setSelectedModel(opt.defaultModel);
              }}
            >
              <SelectTrigger className="h-8 w-[130px] text-xs">
                <SelectValue placeholder="Provider" />
              </SelectTrigger>
              <SelectContent>
                {PROVIDER_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value} className="text-xs">
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={scope}
              onValueChange={(v) => setScope(v as 'all' | 'meeting')}
            >
              <SelectTrigger className="h-8 w-[140px] text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all" className="text-xs">All meetings</SelectItem>
                <SelectItem
                  value="meeting"
                  disabled={!urlMeetingId}
                  className="text-xs"
                >
                  This meeting
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-4">
          {messages.length === 0 ? (
            <div className="space-y-6">
              <div className="text-center">
                <p className="text-sm text-muted-foreground">
                  Ask anything about your meetings, or pick a suggestion below.
                </p>
              </div>
              <div className="grid gap-2">
                {SUGGESTED_PROMPTS.map((prompt) => (
                  <button
                    type="button"
                    key={prompt}
                    onClick={() => sendMessage(prompt)}
                    disabled={loading}
                    className={cn(
                      'w-full rounded-xl border border-border/60 bg-secondary/40 px-4 py-3 text-left text-sm text-foreground',
                      'transition-colors hover:border-primary/50 hover:bg-primary/5',
                      'focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40',
                      'disabled:cursor-not-allowed disabled:opacity-50'
                    )}
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {messages.map((msg, i) => (
                <ChatMessage
                  key={i}
                  role={msg.role}
                  content={msg.content}
                  sources={msg.sources}
                  onSourceClick={navigateToMeeting}
                />
              ))}
              {loading && (
                <div className="flex justify-start">
                  <div className="rounded-2xl border border-border/60 bg-card px-4 py-3">
                    <span className="inline-flex gap-1 text-muted-foreground">
                      <span className="animate-bounce [animation-delay:0ms]">.</span>
                      <span className="animate-bounce [animation-delay:150ms]">.</span>
                      <span className="animate-bounce [animation-delay:300ms]">.</span>
                    </span>
                  </div>
                </div>
              )}
              <div ref={endRef} />
            </div>
          )}
        </div>

        <div className="border-t border-border/60 px-6 py-4">
          <div
            className={cn(
              'flex items-center gap-3 rounded-xl border border-border/60 bg-secondary/40 px-4 py-2',
              'focus-within:border-primary/50 focus-within:bg-primary/5'
            )}
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={loading}
              placeholder="Ask about your meetings…"
              className="flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none disabled:cursor-not-allowed"
            />
            <Button
              size="icon"
              onClick={() => sendMessage(input)}
              disabled={loading || !input.trim()}
              className="size-8 shrink-0"
            >
              <Send className="size-3.5" />
            </Button>
          </div>
        </div>
      </div>

      {/* Right: Source context */}
      <div className="flex w-[40%] flex-col bg-background">
        <div className="border-b border-border/60 px-6 py-4">
          <h2 className="text-sm font-semibold text-foreground">Source Context</h2>
          <p className="text-xs text-muted-foreground">
            References from AI responses
          </p>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-4">
          {latestSources.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-center">
              <div className="mb-4 flex size-14 items-center justify-center rounded-2xl bg-secondary/60 ring-1 ring-border/60">
                <FileText className="size-6 text-muted-foreground/60" />
              </div>
              <p className="text-sm text-muted-foreground">
                Sources will appear here when the AI responds
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {latestSources.map((source, i) => (
                <button
                  type="button"
                  key={i}
                  onClick={() => navigateToMeeting(source.meeting_id)}
                  className={cn(
                    'w-full rounded-xl border border-border/60 bg-secondary/40 p-4 text-left',
                    'transition-colors hover:border-primary/50 hover:bg-primary/5',
                    'focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40'
                  )}
                >
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <p className="truncate text-sm font-semibold text-foreground">
                      {source.meeting_title}
                    </p>
                    <span className="shrink-0 rounded-full bg-secondary px-2 py-0.5 text-xs text-muted-foreground">
                      {source.item_type}
                    </span>
                  </div>
                  <p className="line-clamp-3 text-xs leading-relaxed text-muted-foreground">
                    {source.content}
                  </p>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
