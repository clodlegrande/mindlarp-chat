import type { CatalogModel } from './types';

/**
 * MindLarp serves its own models through one OpenAI-compatible gateway. The
 * catalog mirrors mindlarp.com/models, which is the public source of truth.
 * Every user shares a single server-side key; there are no per-user providers.
 */
export const GATEWAY_PROVIDER = 'mindlarp';

export const GATEWAY_MODELS: CatalogModel[] = [
  { id: 'larp-1', label: 'Larp 1', contextWindow: 256_000, comingSoon: true },
  { id: 'larp-1-coder', label: 'Larp 1 Coder', contextWindow: 512_000, comingSoon: true },
];

export const DEFAULT_MODEL = 'larp-1';
export const CODE_MODEL = 'larp-1-coder';

export const DEFAULT_GATEWAY_BASE_URL = 'https://api.mindlarp.com/v1';

// Stored rows predating the catalog alignment with mindlarp.com.
const LEGACY_MODEL_IDS: Record<string, string> = {
  'MindLarp-Larp-1': DEFAULT_MODEL,
  'MindLarp-Larp-1-Code': CODE_MODEL,
};

export function normalizeModelId(modelId: string): string {
  return LEGACY_MODEL_IDS[modelId] ?? modelId;
}

export function modelLabel(modelId: string): string {
  const id = normalizeModelId(modelId);
  return GATEWAY_MODELS.find((model) => model.id === id)?.label ?? modelId;
}

export function isKnownModel(modelId: string): boolean {
  return GATEWAY_MODELS.some((model) => model.id === normalizeModelId(modelId));
}
