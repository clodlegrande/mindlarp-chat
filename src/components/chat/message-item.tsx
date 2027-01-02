'use client';

import { isToolUIPart } from 'ai';
import { Check, Copy, FileIcon, NotebookPen, RefreshCw } from 'lucide-react';
import { useState } from 'react';

import { Markdown } from '@/components/chat/markdown';
import { ToolPart } from '@/components/chat/tool-part';
import { Badge } from '@/components/ui/misc';
import type { ChatUIMessage } from '@/lib/types';
import { cn } from '@/lib/utils';

export function MessageItem({
  message,
  isLast,
  streaming,
  onRegenerate,
}: {
  message: ChatUIMessage;
  isLast: boolean;
  streaming: boolean;
  onRegenerate: (messageId: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  const isUser = message.role === 'user';
  const text = message.parts
    .filter((part) => part.type === 'text')
    .map((part) => part.text)
    .join('\n');

  async function copyText() {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  const showCaret = streaming && isLast && !isUser;

  return (
    <article className={cn('group rise-in', isUser && 'flex justify-end')}>
      {!isUser && (
        <div className="assistant-signature">
          <svg viewBox="0 0 20 20" aria-hidden>
            <path
              d="M4 18V12a8 8 0 0 1 8-8h3"
              fill="none"
              stroke="currentColor"
              strokeWidth="3.4"
            />
          </svg>
          MindLarp
        </div>
      )}
      {!isUser &&
        (message.metadata?.status === 'stopped' || message.metadata?.status === 'error') && (
          <div className="mb-1.5 flex items-center gap-2">
            {message.metadata?.status === 'stopped' && <Badge>stopped</Badge>}
            {message.metadata?.status === 'error' && <Badge tone="danger">error</Badge>}
          </div>
        )}

      <div
        className={cn(
          isUser && 'user-turn max-w-[88%] bg-accent-soft px-4 py-2.5 sm:max-w-[80%] sm:px-5',
          !isUser && 'min-w-0',
        )}
      >
        {message.parts.map((part, index) => {
          if (part.type === 'text') {
            if (!part.text) return null;
            return isUser ? (
              <p
                key={index}
                className="text-base leading-[1.6] whitespace-pre-wrap wrap-anywhere text-ink"
              >
                {part.text}
              </p>
            ) : (
              <div
                key={index}
                className={cn(showCaret && index === lastTextIndex(message) && 'stream-caret')}
              >
                <Markdown text={part.text} />
              </div>
            );
          }

          if (part.type === 'reasoning') {
            if (!part.text) return null;
            return (
              <details key={index} className="glass my-2 rounded-xl px-4 py-2.5">
                <summary className="cursor-pointer text-xs text-muted select-none">
                  Reasoning
                </summary>
                <p className="mt-2 text-xs leading-relaxed whitespace-pre-wrap text-muted">
                  {part.text}
                </p>
              </details>
            );
          }

          if (part.type === 'file') {
            return part.mediaType.startsWith('image/') ? (
              // Signed, short-lived storage URLs — next/image optimization does not apply.
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={index}
                src={part.url}
                alt={part.filename ?? 'Attached image'}
                className="my-2 max-h-64 rounded-xl border border-line"
              />
            ) : (
              <span
                key={index}
                className="my-1 inline-flex items-center gap-1.5 rounded-full border border-line bg-raised px-3 py-1 text-xs text-muted"
              >
                <FileIcon size={13.2} /> {part.filename ?? 'attachment'}
              </span>
            );
          }

          if (isToolUIPart(part)) {
            const toolName = 'toolName' in part ? part.toolName : part.type.replace(/^tool-/, '');
            return (
              <ToolPart
                key={part.toolCallId ?? index}
                toolName={toolName}
                state={part.state}
                output={'output' in part ? part.output : undefined}
                errorText={'errorText' in part ? part.errorText : undefined}
              />
            );
          }

          return null;
        })}
        {isUser && message.metadata?.notes && message.metadata.notes.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {message.metadata.notes.map((note) => (
              <span
                key={note.id}
                className="inline-flex items-center gap-1 rounded-full border border-line bg-raised px-2.5 py-0.5 text-[0.6875rem] text-muted"
              >
                <NotebookPen size={11} />
                {note.title}
              </span>
            ))}
          </div>
        )}
      </div>

      {!isUser && text && (
        <div className="mt-1.5 flex items-center gap-0.5 opacity-100 transition-opacity focus-within:opacity-100 sm:opacity-0 sm:group-hover:opacity-100">
          <button
            type="button"
            onClick={() => void copyText()}
            title={copied ? 'Copied' : 'Copy response'}
            aria-label={copied ? 'Copied' : 'Copy response'}
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-muted transition-colors hover:bg-well hover:text-ink"
          >
            {copied ? <Check size={15.4} className="text-success" /> : <Copy size={15.4} />}
          </button>
          {isLast && !streaming && (
            <button
              type="button"
              onClick={() => onRegenerate(message.id)}
              title="Regenerate response"
              aria-label="Regenerate response"
              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-muted transition-colors hover:bg-well hover:text-ink"
            >
              <RefreshCw size={15.4} />
            </button>
          )}
        </div>
      )}
    </article>
  );
}

function lastTextIndex(message: ChatUIMessage) {
  for (let i = message.parts.length - 1; i >= 0; i -= 1) {
    if (message.parts[i].type === 'text') return i;
  }
  return -1;
}
