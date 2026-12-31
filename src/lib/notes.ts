import { MAX_SELECTED_NOTES, MAX_NOTE_TITLE_CHARS } from '@/lib/limits';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Normalize a wiki-link/note title: collapse whitespace and trim. */
export function normalizeNoteTitle(value: string): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, MAX_NOTE_TITLE_CHARS);
}

export function noteTitleKey(value: string): string {
  return normalizeNoteTitle(value).toLowerCase();
}

export interface ParsedWikiLink {
  title: string;
  label: string;
}

export function parseWikiLink(raw: string): ParsedWikiLink | null {
  const pipeIndex = raw.indexOf('|');
  const targetWithHeading = pipeIndex === -1 ? raw : raw.slice(0, pipeIndex);
  const alias = pipeIndex === -1 ? '' : raw.slice(pipeIndex + 1);
  const hashIndex = targetWithHeading.indexOf('#');
  const target = hashIndex === -1 ? targetWithHeading : targetWithHeading.slice(0, hashIndex);
  const heading = hashIndex === -1 ? '' : targetWithHeading.slice(hashIndex + 1);
  const title = normalizeNoteTitle(target);
  if (!title) return null;
  const label = normalizeNoteTitle(alias) || normalizeNoteTitle(heading) || title;
  return { title, label };
}

/**
 * Run `replacer` over the parts of Markdown that are not fenced code blocks or
 * inline code spans, so `[[links]]` inside code examples stay literal.
 */
function mapMarkdownText(content: string, replacer: (segment: string) => string): string {
  const lines = content.split('\n');
  let fence: string | null = null;
  const mapped = lines.map((line) => {
    const trimmed = line.trimStart();
    if (fence) {
      if (trimmed.startsWith(fence)) fence = null;
      return line;
    }
    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fenceMatch) {
      fence = fenceMatch[1];
      return line;
    }
    return line
      .split(/(`+[^`]*`+)/g)
      .map((segment) => (segment.startsWith('`') ? segment : replacer(segment)))
      .join('');
  });
  return mapped.join('\n');
}

/** Extract unique wiki-link target titles in the order they appear. */
export function extractWikiLinks(content: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  mapMarkdownText(content, (segment) =>
    segment.replace(/\[\[([^\[\]\n]+?)\]\]/g, (match, raw: string) => {
      const parsed = parseWikiLink(raw);
      if (parsed) {
        const key = parsed.title.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          found.push(parsed.title);
        }
      }
      return match;
    }),
  );
  return found;
}

function encodeWikiHref(title: string): string {
  return encodeURIComponent(title).replace(/[()*!'~]/g, (char) => {
    const code = char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0');
    return `%${code}`;
  });
}

export function decodeWikiHref(href: string): string | null {
  if (!href.startsWith('#wiki=')) return null;
  try {
    const raw = decodeURIComponent(href.slice('#wiki='.length));
    const title = normalizeNoteTitle(raw);
    return title || null;
  } catch {
    return null;
  }
}

/** Convert [[wiki links]] into Markdown links the preview can intercept. */
export function renderWikiLinks(content: string): string {
  return mapMarkdownText(content, (segment) =>
    segment.replace(/\[\[([^\[\]\n]+?)\]\]/g, (match, raw: string) => {
      const parsed = parseWikiLink(raw);
      if (!parsed) return match;
      const label = parsed.label.replace(/[\[\]]/g, '');
      return `[${label}](#wiki=${encodeWikiHref(parsed.title)})`;
    }),
  );
}

/** Validate note ids from a chat request body; returns null when malformed. */
export function parseNoteIds(value: unknown): string[] | null {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > MAX_SELECTED_NOTES) return null;
  const ids: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string' || !UUID_RE.test(entry)) return null;
    if (!ids.includes(entry)) ids.push(entry);
  }
  return ids;
}
