'use client';

import { Check, Copy } from 'lucide-react';
import { memo, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import remarkGfm from 'remark-gfm';

import { decodeWikiHref, renderWikiLinks } from '@/lib/notes';
import { cn } from '@/lib/utils';

function CodeBlock({ children }: { children: React.ReactNode }) {
  const preRef = useRef<HTMLPreElement>(null);
  const [copied, setCopied] = useState(false);

  const language = (() => {
    const code = (children as React.ReactElement<{ className?: string }>)?.props;
    const match = /language-([\w-]+)/.exec(code?.className ?? '');
    return match?.[1] ?? 'code';
  })();

  async function copy() {
    const text = preRef.current?.textContent ?? '';
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <div className="code-block">
      <div className="code-block-header">
        <span>{language}</span>
        <button
          type="button"
          onClick={() => void copy()}
          className="flex cursor-pointer items-center gap-1 rounded-sm px-1.5 py-0.5 transition-colors hover:text-ink"
        >
          {copied ? <Check size={13.2} /> : <Copy size={13.2} />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre ref={preRef}>{children}</pre>
    </div>
  );
}

export const Markdown = memo(function Markdown({
  text,
  onWikiLink,
  existingTitles,
}: {
  text: string;
  /** When set, [[wiki links]] become clickable note links. */
  onWikiLink?: (title: string) => void;
  existingTitles?: string[];
}) {
  const processed = useMemo(() => (onWikiLink ? renderWikiLinks(text) : text), [text, onWikiLink]);
  const existingKeys = useMemo(
    () => new Set((existingTitles ?? []).map((title) => title.toLowerCase())),
    [existingTitles],
  );

  return (
    <div className="prose-chat">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeHighlight]}
        components={{
          pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
          a: ({ href, children }) => {
            const wikiTitle = href ? decodeWikiHref(href) : null;
            if (wikiTitle && onWikiLink) {
              const missing =
                existingTitles !== undefined && !existingKeys.has(wikiTitle.toLowerCase());
              return (
                <a
                  href={href}
                  onClick={(event) => {
                    event.preventDefault();
                    onWikiLink(wikiTitle);
                  }}
                  className={cn('wiki-link', missing && 'wiki-link-missing')}
                  title={missing ? `Create note "${wikiTitle}"` : `Open note "${wikiTitle}"`}
                >
                  {children}
                </a>
              );
            }
            return (
              <a href={href} target="_blank" rel="noopener noreferrer">
                {children}
              </a>
            );
          },
        }}
      >
        {processed}
      </ReactMarkdown>
    </div>
  );
});
