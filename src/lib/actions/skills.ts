'use server';

import { revalidatePath } from 'next/cache';

import { failure, PublicError, type ActionResult } from '@/lib/action-result';
import { requireUser } from '@/lib/auth';
import {
  MAX_SKILL_DESCRIPTION_CHARS,
  MAX_SKILL_INSTRUCTIONS_CHARS,
  MAX_SKILL_NAME_CHARS,
} from '@/lib/limits';

export interface SkillInput {
  name: string;
  description: string;
  instructions: string;
  enabled: boolean;
}

/** Server actions receive untrusted input: validate and copy only editable columns. */
function cleanSkill(input: unknown): SkillInput {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new PublicError('Invalid skill details.');
  }
  const raw = input as Record<string, unknown>;
  if (typeof raw.name !== 'string') throw new PublicError('Skill name is required.');
  const name = raw.name.trim();
  if (!name) throw new PublicError('Skill name is required.');
  if (name.length > MAX_SKILL_NAME_CHARS) {
    throw new PublicError(`Skill name must be at most ${MAX_SKILL_NAME_CHARS} characters.`);
  }
  if (raw.description !== undefined && typeof raw.description !== 'string') {
    throw new PublicError('Invalid skill description.');
  }
  if (raw.instructions !== undefined && typeof raw.instructions !== 'string') {
    throw new PublicError('Invalid skill instructions.');
  }
  const description = (raw.description as string | undefined) ?? '';
  const instructions = (raw.instructions as string | undefined) ?? '';
  if (description.length > MAX_SKILL_DESCRIPTION_CHARS) {
    throw new PublicError(
      `Skill description must be at most ${MAX_SKILL_DESCRIPTION_CHARS} characters.`,
    );
  }
  if (instructions.length > MAX_SKILL_INSTRUCTIONS_CHARS) {
    throw new PublicError(
      `Skill instructions must be at most ${MAX_SKILL_INSTRUCTIONS_CHARS} characters.`,
    );
  }
  return {
    name,
    description,
    instructions,
    enabled: raw.enabled !== false,
  };
}

export async function createSkill(input: SkillInput): Promise<ActionResult<string>> {
  try {
    const { supabase, user } = await requireUser();
    const clean = cleanSkill(input);

    const { data, error } = await supabase
      .schema('chat')
      .from('skills')
      .insert({ ...clean, user_id: user.id })
      .select('id')
      .single();

    if (error || !data) {
      if (error) console.error('[skills] create failed:', error.message);
      throw new Error('Could not create the skill.');
    }
    revalidatePath('/skills');
    return { ok: true, data: data.id };
  } catch (error) {
    return failure(error);
  }
}

export async function updateSkill(id: string, input: SkillInput): Promise<ActionResult> {
  try {
    const { supabase } = await requireUser();
    const clean = cleanSkill(input);
    const { error } = await supabase
      .schema('chat')
      .from('skills')
      .update(clean)
      .eq('id', id);
    if (error) throw new Error(error.message);
    revalidatePath('/skills');
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}

export async function deleteSkill(id: string): Promise<ActionResult> {
  try {
    const { supabase } = await requireUser();
    const { error } = await supabase.schema('chat').from('skills').delete().eq('id', id);
    if (error) throw new Error(error.message);
    revalidatePath('/skills');
    return { ok: true };
  } catch (error) {
    return failure(error);
  }
}
