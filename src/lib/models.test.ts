import { describe, expect, it } from 'vitest';

import {
  CODE_MODEL,
  DEFAULT_MODEL,
  GATEWAY_MODELS,
  isKnownModel,
  modelLabel,
  normalizeModelId,
} from './models';

describe('model catalog', () => {
  it('mirrors the public mindlarp.com catalog', () => {
    expect(GATEWAY_MODELS).toEqual([
      { id: 'larp-1', label: 'Larp 1', contextWindow: 256_000, comingSoon: true },
      { id: 'larp-1-coder', label: 'Larp 1 Coder', contextWindow: 512_000, comingSoon: true },
    ]);
    expect(GATEWAY_MODELS.map((model) => model.id)).toEqual([DEFAULT_MODEL, CODE_MODEL]);
  });

  it('resolves labels with raw-id fallback', () => {
    expect(modelLabel(DEFAULT_MODEL)).toBe('Larp 1');
    expect(modelLabel(CODE_MODEL)).toBe('Larp 1 Coder');
    expect(modelLabel('unknown-model')).toBe('unknown-model');
  });

  it('recognizes known models', () => {
    expect(isKnownModel(CODE_MODEL)).toBe(true);
    expect(isKnownModel('gpt-5.2')).toBe(false);
  });

  it('maps pre-alignment ids onto the current catalog', () => {
    expect(normalizeModelId('MindLarp-Larp-1')).toBe(DEFAULT_MODEL);
    expect(normalizeModelId('MindLarp-Larp-1-Code')).toBe(CODE_MODEL);
    expect(normalizeModelId(CODE_MODEL)).toBe(CODE_MODEL);
    expect(isKnownModel('MindLarp-Larp-1-Code')).toBe(true);
  });
});
