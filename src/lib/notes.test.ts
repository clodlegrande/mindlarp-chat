import { describe, expect, it } from 'vitest';

import {
  decodeWikiHref,
  extractWikiLinks,
  parseNoteIds,
  renderWikiLinks,
} from './notes';

describe('extractWikiLinks', () => {
  it('extracts unique titles in order, ignoring headings and aliases', () => {
    const content = [
      'See [[Alpha]], [[Beta|the second]] and [[Alpha#Section]].',
      'Also [[ Gamma  Two ]].',
    ].join('\n');
    expect(extractWikiLinks(content)).toEqual(['Alpha', 'Beta', 'Gamma Two']);
  });

  it('ignores links inside code fences and inline code', () => {
    const content = [
      'Real [[Note]]',
      '`[[Inline]]`',
      '```md',
      '[[Fenced]]',
      '```',
      'After [[Next]]',
    ].join('\n');
    expect(extractWikiLinks(content)).toEqual(['Note', 'Next']);
  });
});

describe('renderWikiLinks', () => {
  it('turns links into clickable hash links that decode back', () => {
    const rendered = renderWikiLinks('Hello [[My Note|alias]] and [[Other (1)]]');
    expect(rendered).toContain('[alias](#wiki=');
    expect(rendered.match(/#wiki=/g)).toHaveLength(2);
    const href = /\]\((#[^)]+)\)/.exec(rendered)?.[1];
    expect(href && decodeWikiHref(href)).toBe('My Note');
  });

  it('leaves code blocks untouched', () => {
    const content = '```\n[[Code]]\n```';
    expect(renderWikiLinks(content)).toBe(content);
  });
});

describe('parseNoteIds', () => {
  const id = '11111111-2222-4333-8444-555555555555';

  it('accepts bounded uuid arrays', () => {
    expect(parseNoteIds(undefined)).toEqual([]);
    expect(parseNoteIds([id, id])).toEqual([id]);
  });

  it('rejects malformed or oversized selections', () => {
    expect(parseNoteIds('nope')).toBeNull();
    expect(parseNoteIds(['not-a-uuid'])).toBeNull();
    expect(
      parseNoteIds(Array.from({ length: 9 }, (_, i) => `${i}1111111-2222-4333-8444-555555555555`)),
    ).toBeNull();
  });
});
