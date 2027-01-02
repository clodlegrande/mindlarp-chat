import 'server-only';

import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { LanguageModel } from 'ai';

export interface ModelTarget {
  model: string;
  apiKey: string;
  baseUrl: string;
}

/**
 * All requests go to the MindLarp OpenAI-compatible gateway with the shared
 * server-side key. There are no per-user providers.
 */
export function resolveLanguageModel(target: ModelTarget): LanguageModel {
  return createOpenAICompatible({
    name: 'mindlarp',
    includeUsage: true,
    baseURL: target.baseUrl,
    apiKey: target.apiKey,
  })(target.model);
}
