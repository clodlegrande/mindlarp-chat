import { MAX_HISTORY_MESSAGES, MAX_OUTPUT_TOKENS } from '@/lib/limits';
import { CONTEXT_WINDOW } from '@/lib/models';
import type { ChatUIMessage } from '@/lib/types';
import { countTokens } from 'gpt-tokenizer/encoding/o200k_base';
import type { ToolSet } from 'ai';
import { z } from 'zod';

// Admission estimates only. The gateway reports the actual usage on settlement.
export function estimateTokens(value: unknown) {
  let media = 0;
  const text = JSON.stringify(value, (_key, item) => {
    if (item && (item.type === 'file' || item.type === 'image')) {
      media += 1024;
      return '[attachment]';
    }
    return item;
  });
  return media + countTokens(text ?? '', { disallowedSpecial: new Set() });
}

export function instructionTokens(system: string, tools: ToolSet) {
  const schemas = Object.entries(tools).map(([name, tool]) => ({
    name,
    description: tool.description,
    schema:
      tool.inputSchema instanceof z.ZodType
        ? z.toJSONSchema(tool.inputSchema, { io: 'input', unrepresentable: 'any' })
        : undefined,
  }));
  return estimateTokens([system, schemas]);
}

// Keep the newest complete messages. Always count the latest request so the
// route can reject it before reserving quota if it alone fills the window.
export function fitPromptHistory(
  messages: ChatUIMessage[],
  instructions: number,
  requested: number,
) {
  const cap =
    MAX_OUTPUT_TOKENS > 0 && Number.isFinite(MAX_OUTPUT_TOKENS) ? MAX_OUTPUT_TOKENS : 8192;
  const output = Number.isFinite(requested) ? Math.max(1, Math.min(cap, requested)) : cap;
  let inputTokens = instructions;
  let messageCount = 0;
  for (let i = messages.length - 1; i >= 0 && messageCount < MAX_HISTORY_MESSAGES; i--) {
    const { role, parts } = messages[i];
    const size = estimateTokens([{ role, parts }]);
    if (messageCount && inputTokens + size + output > CONTEXT_WINDOW) break;
    inputTokens += size;
    messageCount++;
    if (inputTokens + output >= CONTEXT_WINDOW) break;
  }
  return { messageCount, inputTokens };
}
