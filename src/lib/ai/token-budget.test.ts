import { expect, it } from 'vitest';
import type { ChatUIMessage } from '@/lib/types';
import { estimateTokens, fitPromptHistory } from './token-budget';

const message = (text: string): ChatUIMessage => ({
  id: 'test',
  role: 'user',
  parts: [{ type: 'text', text }],
});

it('keeps history beyond the old 400k character cutoff when it fits', () => {
  const history = [message('hello world '.repeat(34000)), message('continue')];
  expect(fitPromptHistory(history, 100, 4096).messageCount).toBe(2);
});

it('fits whole messages around instructions and output at the 1M boundary', () => {
  const { role, parts } = message('x');
  const size = estimateTokens([{ role, parts }]);
  const messages = [message('x'), message('x')];
  const instructions = 1_000_000 - 2 * size - 4096;
  expect(fitPromptHistory(messages, instructions, 4096).messageCount).toBe(2);
  expect(fitPromptHistory(messages, instructions + 1, 4096).messageCount).toBe(1);
  expect(fitPromptHistory(messages, 1_000_000 - size, 4096)).toEqual({
    messageCount: 1,
    inputTokens: 1_000_000,
  });
});
