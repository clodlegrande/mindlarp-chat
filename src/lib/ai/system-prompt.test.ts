import { describe, expect, it } from 'vitest';

import { buildSystemPrompt } from './system-prompt';

const base = {
  settings: { system_prompt: '', response_language: 'en' },
  now: new Date('2026-11-25T00:00:00Z'),
};

describe('buildSystemPrompt', () => {
  it('includes identity and date', () => {
    const prompt = buildSystemPrompt(base);
    expect(prompt).toContain('MindLarp Chat');
    expect(prompt).toContain('2026-11-25');
  });

  it('enforces the response language', () => {
    const prompt = buildSystemPrompt({
      ...base,
      settings: { ...base.settings, response_language: 'ru' },
    });
    expect(prompt).toContain('respond in Russian');
  });

  it('skips language instruction in auto mode', () => {
    const prompt = buildSystemPrompt({
      ...base,
      settings: { ...base.settings, response_language: 'auto' },
    });
    expect(prompt).not.toContain('Always respond in');
  });

  it('includes project instructions and knowledge listing', () => {
    const prompt = buildSystemPrompt({
      ...base,
      project: { name: 'Launch', instructions: 'Be brief.' },
      projectFiles: [{ name: 'brief.md', extracted_text: 'content' }],
    });
    expect(prompt).toContain('"Launch"');
    expect(prompt).toContain('Be brief.');
    expect(prompt).toContain('brief.md');
    expect(prompt).toContain('readProjectFile');
  });

  it('includes builtin and custom skill instructions', () => {
    const prompt = buildSystemPrompt({
      ...base,
      enabledSkillKeys: ['pdf'],
      customSkills: [{ name: 'Legal reviewer', instructions: 'Cite clauses.' }],
    });
    expect(prompt).toContain('createPdf');
    expect(prompt).toContain('Legal reviewer');
    expect(prompt).toContain('Cite clauses.');
  });

  it('includes selected notes as context', () => {
    const prompt = buildSystemPrompt({
      ...base,
      notes: [{ title: 'Project brief', content: 'Ship in May.' }],
    });
    expect(prompt).toContain('[Note: Project brief]');
    expect(prompt).toContain('Ship in May.');
  });

  it('skips selected notes when none are attached', () => {
    expect(buildSystemPrompt(base)).not.toContain('[Note:');
  });

  it('bounds attached note context to the shared budget', () => {
    const prompt = buildSystemPrompt({
      ...base,
      notes: [{ title: 'Big note', content: 'x'.repeat(60_000) }],
    });
    expect(prompt).toContain('[Note: Big note]');
    expect(prompt.length).toBeLessThan(60_000);
    expect(prompt).toContain('…');
  });

  it('adds agent mode guidance only when enabled', () => {
    expect(buildSystemPrompt(base)).not.toContain('Agent mode is ON');
    expect(buildSystemPrompt({ ...base, mode: 'agent' })).toContain('Agent mode is ON');
  });

  it('adds coding agent guidance only in coding mode', () => {
    expect(buildSystemPrompt(base)).not.toContain('Coding agent mode is ON');
    expect(buildSystemPrompt({ ...base, mode: 'agent' })).not.toContain('Coding agent mode is ON');
    const prompt = buildSystemPrompt({ ...base, mode: 'coding' });
    expect(prompt).toContain('Coding agent mode is ON');
    expect(prompt).toContain('writeCodeFile');
    expect(prompt).toContain('setTaskPlan');
  });
});
