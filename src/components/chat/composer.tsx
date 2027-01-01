'use client';

import { ArrowUp, Plus, Square, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { formatBytes } from '@/lib/utils';

const MAX_FILES = 6;
const MAX_FILE_BYTES = 10 * 1024 * 1024;

const PLACEHOLDERS = [
  'How can I help you today?',
  'Ask anything — or attach a file…',
  'Summarize a document or draft a plan…',
  'Turn an idea into a deck or a PDF…',
];

export function Composer({
  streaming,
  sendOnEnter,
  toolbar,
  context,
  onSend,
  onStop,
}: {
  streaming: boolean;
  sendOnEnter: boolean;
  toolbar: React.ReactNode;
  /** Chips for attached context (e.g. selected notes), rendered above the input. */
  context?: React.ReactNode;
  onSend: (text: string, files: File[]) => void;
  onStop: () => void;
}) {
  const [text, setText] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [fileError, setFileError] = useState('');
  const [placeholderIndex, setPlaceholderIndex] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Rotate the idle placeholder so the empty composer feels awake.
  useEffect(() => {
    if (text || streaming) return;
    const id = setInterval(
      () => setPlaceholderIndex((index) => (index + 1) % PLACEHOLDERS.length),
      5000,
    );
    return () => clearInterval(id);
  }, [text, streaming]);

  function resize() {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = 'auto';
    const nextHeight = Math.min(textarea.scrollHeight, 200);
    textarea.style.height = `${nextHeight}px`;
    textarea.style.overflowY = textarea.scrollHeight > nextHeight ? 'auto' : 'hidden';
  }

  function submit() {
    const trimmed = text.trim();
    if ((!trimmed && files.length === 0) || streaming) return;
    // Release input focus immediately so mobile virtual keyboards close after sending.
    textareaRef.current?.blur();
    onSend(trimmed, files);
    setText('');
    setFiles([]);
    setFileError('');
    requestAnimationFrame(resize);
  }

  function addFiles(incoming: FileList | null) {
    if (!incoming) return;
    const next = [...files];
    for (const file of Array.from(incoming)) {
      if (next.length >= MAX_FILES) {
        setFileError(`Up to ${MAX_FILES} files per message.`);
        break;
      }
      if (file.size > MAX_FILE_BYTES) {
        setFileError(`${file.name} is larger than 10 MB.`);
        continue;
      }
      next.push(file);
    }
    setFiles(next);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  const canSend = Boolean(text.trim() || files.length > 0);

  return (
    <div className="chat-composer glass rounded-[1.5rem] transition-[border-color,box-shadow] focus-within:border-accent/40 focus-within:ring-2 focus-within:ring-accent/10 sm:rounded-[1.75rem]">
      {(files.length > 0 || context) && (
        <div className="flex flex-wrap gap-1.5 px-3.5 pt-3 sm:px-4">
          {context}
          {files.map((file, index) => (
            <span
              key={`${file.name}-${index}`}
              className="glass inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs"
            >
              <span className="max-w-36 truncate">{file.name}</span>
              <span className="text-muted">{formatBytes(file.size)}</span>
              <button
                type="button"
                aria-label={`Remove ${file.name}`}
                onClick={() => setFiles(files.filter((_, i) => i !== index))}
                className="cursor-pointer text-muted hover:text-ink"
              >
                <X size={12.1} />
              </button>
            </span>
          ))}
        </div>
      )}
      {fileError && <p className="px-4 pt-2 text-xs text-danger sm:px-5">{fileError}</p>}

      <div className="relative">
        {!text && (
          <span
            key={placeholderIndex}
            aria-hidden
            className="fade-in pointer-events-none absolute inset-x-4 top-3.5 truncate text-base leading-[1.55] text-muted/70 sm:inset-x-5 sm:top-4"
          >
            {PLACEHOLDERS[placeholderIndex]}
          </span>
        )}
        <textarea
          ref={textareaRef}
          value={text}
          autoFocus={false}
          rows={1}
          placeholder=""
          aria-label="Message"
          onChange={(event) => {
            setText(event.target.value);
            resize();
          }}
          onKeyDown={(event) => {
            if (
              event.key === 'Enter' &&
              !event.shiftKey &&
              sendOnEnter &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              submit();
            }
          }}
          className="max-h-50 min-h-[3.25rem] w-full min-w-0 resize-none overflow-y-hidden bg-transparent px-4 pt-3.5 pb-1.5 text-base leading-[1.55] text-ink placeholder:text-muted/70 focus:outline-none sm:min-h-[3.5rem] sm:px-5 sm:pt-4 sm:pb-2"
        />
      </div>

      <div className="flex min-w-0 flex-nowrap items-center gap-1 px-2.5 pb-2.5 sm:gap-1.5 sm:px-3 sm:pb-3">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/*,.pdf,.txt,.md,.csv,.json,.log,.yaml,.yml,.xml,.html,.css,.js,.ts,.tsx,.jsx,.py,.go,.rs,.sql"
          className="hidden"
          onChange={(event) => addFiles(event.target.files)}
        />
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Attach files"
          title="Attach files"
          onClick={() => fileInputRef.current?.click()}
          className="h-9 w-9 text-ink transition-[transform,background-color] hover:rotate-90 hover:bg-ink/10"
        >
          <Plus size={19.8} />
        </Button>
        <div className="flex min-w-0 flex-1 flex-nowrap items-center gap-0.5 sm:gap-1.5">
          {toolbar}
        </div>
        <div className="ml-auto shrink-0">
          {streaming ? (
            <button
              type="button"
              aria-label="Stop generating"
              title="Stop generating"
              onClick={onStop}
              className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full bg-ink text-paper shadow-xs transition-opacity hover:opacity-85"
            >
              <Square size={13.2} fill="currentColor" />
            </button>
          ) : (
            <button
              type="button"
              aria-label="Send message"
              title="Send message"
              disabled={!canSend}
              onClick={submit}
              className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full bg-ink text-paper shadow-xs transition-[opacity,transform,background-color] hover:opacity-90 disabled:scale-95 disabled:cursor-default disabled:bg-ink/15 disabled:text-muted disabled:shadow-none"
            >
              <ArrowUp size={17.6} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
