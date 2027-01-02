import type { CatalogModel } from './types';

/**
 * MindLarp serves its own models through one OpenAI-compatible gateway. The
 * catalog mirrors mindlarp.com/models, which is the public source of truth.
 * Every user shares a single server-side key; there are no per-user providers.
 */
export const GATEWAY_PROVIDER = 'mindlarp';

export const CONTEXT_WINDOW = 1_000_000;

export const GATEWAY_MODELS: CatalogModel[] = [
  { id: 'larp-1', label: 'Larp 1', contextWindow: CONTEXT_WINDOW },
  { id: 'larp-1-coder', label: 'Larp 1 Coder', contextWindow: CONTEXT_WINDOW },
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

/**
 * Strict server-side allow-list. In production only catalog models are
 * accepted. Local development against the loopback mock provider may also use
 * its `mock-1` fixture model (never allowed against the real gateway).
 */
export function isAllowedModel(modelId: string): boolean {
  if (typeof modelId !== 'string' || !modelId.trim()) return false;
  const id = normalizeModelId(modelId.trim());
  if (isKnownModel(id)) return true;
  if (process.env.NODE_ENV === 'production' || id !== 'mock-1') return false;
  const baseUrl = process.env.MINDLARP_GATEWAY_BASE_URL || '';
  try {
    const hostname = new URL(baseUrl).hostname;
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
  } catch {
    return false;
  }
}
