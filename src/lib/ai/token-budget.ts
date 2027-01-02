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
