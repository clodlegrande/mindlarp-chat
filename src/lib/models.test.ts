import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  CODE_MODEL,
  DEFAULT_MODEL,
  GATEWAY_MODELS,
  isAllowedModel,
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

describe('model allow-list', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('accepts catalog models and legacy aliases only', () => {
    expect(isAllowedModel(DEFAULT_MODEL)).toBe(true);
    expect(isAllowedModel(CODE_MODEL)).toBe(true);
    expect(isAllowedModel('MindLarp-Larp-1')).toBe(true);
    expect(isAllowedModel('gpt-5.2')).toBe(false);
    expect(isAllowedModel('')).toBe(false);
  });

  it('allows the mock fixture only for a loopback local gateway', () => {
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('MINDLARP_GATEWAY_BASE_URL', 'http://127.0.0.1:4010/v1');
    expect(isAllowedModel('mock-1')).toBe(true);

    vi.stubEnv('MINDLARP_GATEWAY_BASE_URL', 'https://api.mindlarp.com/v1');
    expect(isAllowedModel('mock-1')).toBe(false);
  });

  it('never allows the mock fixture in production', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('MINDLARP_GATEWAY_BASE_URL', 'http://127.0.0.1:4010/v1');
    expect(isAllowedModel('mock-1')).toBe(false);
  });
});
