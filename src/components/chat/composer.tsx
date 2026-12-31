'use client';

import { ArrowUp, Plus, Square, X } from 'lucide-react';
import { useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { formatBytes } from '@/lib/utils';

const MAX_FILES = 6;
const MAX_FILE_BYTES = 10 * 1024 * 1024;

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
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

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

  return (
    <div className="chat-composer rounded-[18px] border border-line bg-raised shadow-[0_2px_12px_rgba(0,0,0,0.04)] transition-colors focus-within:border-accent/50">
      {(files.length > 0 || context) && (
        <div className="flex flex-wrap gap-1.5 border-b border-line px-3 py-2">
          {context}
          {files.map((file, index) => (
            <span
              key={`${file.name}-${index}`}
              className="inline-flex items-center gap-1.5 rounded-md border border-line bg-raised px-2 py-1 text-xs"
            >
              {file.name}
              <span className="text-muted">{formatBytes(file.size)}</span>
              <button
                type="button"
                aria-label={`Remove ${file.name}`}
                onClick={() => setFiles(files.filter((_, i) => i !== index))}
                className="cursor-pointer text-muted hover:text-ink"
              >
                <X size={11} />
              </button>
            </span>
          ))}
        </div>
      )}
      {fileError && <p className="px-3 pt-2 text-xs text-danger">{fileError}</p>}

      <textarea
        ref={textareaRef}
        value={text}
        autoFocus={false}
        rows={1}
        placeholder="How can I help you today?"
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
        className="max-h-50 min-h-[68px] w-full min-w-0 resize-none overflow-y-hidden bg-transparent px-4 py-4 text-base leading-[1.55] text-ink placeholder:text-muted/65 focus:outline-none"
      />

      <div className="flex min-w-0 flex-nowrap items-center gap-1 px-2 pb-2 sm:gap-1.5">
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
          className="text-muted hover:bg-raised hover:text-ink"
        >
          <Plus size={16} />
        </Button>
        <div className="flex min-w-0 flex-1 flex-nowrap items-center gap-1 overflow-hidden sm:gap-1.5">
          {toolbar}
        </div>
        <div className="ml-auto shrink-0">
          {streaming ? (
            <button
              type="button"
              aria-label="Stop generating"
              title="Stop generating"
              onClick={onStop}
              className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full border border-line bg-raised text-ink transition-colors hover:bg-surface"
            >
              <Square size={12} />
            </button>
          ) : (
            <button
              type="button"
              aria-label="Send message"
              title="Send message"
              disabled={!text.trim() && files.length === 0}
              onClick={submit}
              className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full bg-accent text-white transition-opacity hover:opacity-90 disabled:cursor-default disabled:opacity-30"
            >
              <ArrowUp size={15} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
