import {
  MAX_NOTE_CONTEXT_CHARS,
  MAX_NOTE_TITLE_CHARS,
  MAX_PROJECT_FILES_PER_USER,
  MAX_PROJECT_INSTRUCTIONS_CHARS,
  MAX_PROJECT_NAME_CHARS,
  MAX_SELECTED_NOTES,
  MAX_SKILL_INSTRUCTIONS_CHARS,
  MAX_SKILL_NAME_CHARS,
  MAX_SYSTEM_PROMPT_CHARS,
} from '@/lib/limits';
import { builtinSkill } from '@/lib/skills';
import type { ChatMode, ChatSettings, Note, Project, ProjectFile, Skill } from '@/lib/types';

export interface SystemPromptInput {
  settings: Pick<ChatSettings, 'system_prompt' | 'response_language'>;
  project?: Pick<Project, 'name' | 'instructions'> | null;
  projectFiles?: Pick<ProjectFile, 'name' | 'extracted_text'>[];
  enabledSkillKeys?: string[];
  customSkills?: Pick<Skill, 'name' | 'instructions'>[];
  notes?: Pick<Note, 'title' | 'content'>[];
  mode?: ChatMode;
  now?: Date;
}

const LANGUAGE_NAMES: Record<string, string> = {
  en: 'English',
  ru: 'Russian',
  es: 'Spanish',
  de: 'German',
  fr: 'French',
  zh: 'Chinese',
};

export function buildSystemPrompt(input: SystemPromptInput): string {
  const sections: string[] = [];
  const now = input.now ?? new Date();

  sections.push(
    [
      'You are MindLarp Chat, a precise and helpful AI assistant.',
      `Today is ${now.toISOString().slice(0, 10)}.`,
      'Write in a clear, direct style. Use Markdown for structure and fenced code blocks with language tags.',
    ].join(' '),
  );

  const language = input.settings.response_language;
  if (language && language !== 'auto') {
    const name = LANGUAGE_NAMES[language] ?? language;
    sections.push(`Always respond in ${name}, regardless of the language of the question.`);
  }

  const customPrompt = input.settings.system_prompt.trim().slice(0, MAX_SYSTEM_PROMPT_CHARS);
  if (customPrompt) {
    sections.push(`User instructions:\n${customPrompt}`);
  }

  if (input.project) {
    const projectName = input.project.name.slice(0, MAX_PROJECT_NAME_CHARS);
    const projectLines = [`This conversation belongs to the project "${projectName}".`];
    const instructions = input.project.instructions
      .trim()
      .slice(0, MAX_PROJECT_INSTRUCTIONS_CHARS);
    if (instructions) {
      projectLines.push(`Project instructions:\n${instructions}`);
    }
    sections.push(projectLines.join('\n'));
  }

  const files = (input.projectFiles ?? []).slice(0, MAX_PROJECT_FILES_PER_USER);
  if (files.length > 0) {
    const listing = files.map((file) => `- ${file.name.slice(0, 200)}`).join('\n');
    sections.push(`Project knowledge files (use readProjectFile to read them):\n${listing}`);
  }

  const selectedNotes = (input.notes ?? []).slice(0, MAX_SELECTED_NOTES);
  if (selectedNotes.length > 0) {
    const noteBlocks: string[] = [];
    let remaining = MAX_NOTE_CONTEXT_CHARS;
    for (const note of selectedNotes) {
      if (remaining <= 0) break;
      const title = note.title.trim().slice(0, MAX_NOTE_TITLE_CHARS) || 'Untitled';
      const header = `[Note: ${title}]`;
      const budget = remaining - header.length - 2;
      if (budget <= 0) break;
      const body = note.content.trim();
      const clipped = body.length > budget ? `${body.slice(0, budget)}…` : body;
      const block = `${header}\n${clipped || '(empty note)'}`;
      noteBlocks.push(block);
      remaining -= block.length + 2;
    }
    if (noteBlocks.length > 0) {
      sections.push(
        [
          'The user attached the following notes as reference context for this message. Use them when relevant:',
          noteBlocks.join('\n\n'),
        ].join('\n\n'),
      );
    }
  }

  const skillInstructions: string[] = [];
  for (const key of (input.enabledSkillKeys ?? []).slice(0, 20)) {
    const skill = builtinSkill(key);
    if (skill) skillInstructions.push(`[${skill.name}]\n${skill.instructions}`);
  }
  for (const skill of (input.customSkills ?? []).slice(0, 20)) {
    const instructions = skill.instructions.trim().slice(0, MAX_SKILL_INSTRUCTIONS_CHARS);
    if (instructions) {
      skillInstructions.push(`[${skill.name.slice(0, MAX_SKILL_NAME_CHARS)}]\n${instructions}`);
    }
  }
  if (skillInstructions.length > 0) {
    sections.push(`Active skills:\n${skillInstructions.join('\n\n')}`);
  }

  if (input.mode === 'agent') {
    sections.push(
      [
        'Agent mode is ON: you may call tools to accomplish the task end to end.',
        'Plan briefly, act with tools, verify the result, then report what you did.',
        'Prefer producing a concrete artifact (file) over describing how to make one.',
      ].join(' '),
    );
  }

  if (input.mode === 'coding') {
    sections.push(
      [
        'Coding agent mode is ON. You are an autonomous software engineering agent.',
        'Work in a deliberate loop: (1) restate the goal and constraints, (2) lay out a short task plan with setTaskPlan, (3) implement step by step, (4) review your own output for correctness, edge cases and consistency, (5) report what you built and how to use it.',
        'Produce real, complete, runnable code as file artifacts via writeCodeFile — never leave placeholders like "..." or "rest of code here". Update the plan status as you progress.',
        'Prefer small, well-named files with clear structure. Include imports, types and error handling. Match the language, framework and conventions the user asks for; if unspecified, choose idiomatic defaults and state them.',
        'For web UIs you may also use createHtmlArtifact to deliver a self-contained, previewable page.',
        'You cannot execute code in this environment: verify by careful reasoning and self-review instead of running it, and say so when relevant.',
        'Keep the user oriented: surface the plan, mark steps done, and end with a concise summary plus the files you created.',
      ].join(' '),
    );
  }

  return sections.join('\n\n');
}
