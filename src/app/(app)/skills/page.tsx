import { FileCheck2, FileText, LayoutDashboard, Presentation } from 'lucide-react';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { SkillsManager } from '@/components/skills/skills-manager';
import { Badge } from '@/components/ui/misc';
import { BUILTIN_SKILLS } from '@/lib/skills';
import { createClient } from '@/lib/supabase/server';
import type { Skill } from '@/lib/types';

export const metadata: Metadata = { title: 'Skills' };

const SKILL_ICONS: Record<string, typeof Presentation> = {
  presentations: Presentation,
  pdf: FileText,
  documents: FileCheck2,
  html: LayoutDashboard,
};

export default async function SkillsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect('/sign-in');

  const { data: skills } = await supabase
    .schema('chat')
    .from('skills')
    .select('*')
    .order('created_at')
    .limit(200);

  return (
    <div className="workspace-ambient h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:py-10 md:px-6">
        <header className="mb-8">
          <p className="label mb-2">Capabilities</p>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Skills</h1>
          <p className="mt-1.5 max-w-lg text-sm text-muted sm:text-base">
            Skills extend what the model can do in a chat. Built-in skills produce real files;
            enable them per chat from the composer, or set defaults per project.
          </p>
        </header>

        <section className="mb-10">
          <h2 className="label mb-3">Built-in</h2>
          <div className="grid gap-3.5 sm:grid-cols-2">
            {BUILTIN_SKILLS.map((skill) => {
              const Icon = SKILL_ICONS[skill.key] ?? LayoutDashboard;
              return (
                <article key={skill.key} className="surface-card rounded-2xl p-5">
                  <div className="mb-3 flex items-center gap-3">
                    <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-accent/20 bg-accent/10 text-accent">
                      <Icon size={19.8} />
                    </span>
                    <h3 className="text-sm font-semibold">{skill.name}</h3>
                  </div>
                  <p className="text-[0.8125rem] leading-relaxed text-muted">{skill.description}</p>
                  <div className="mt-3.5 flex flex-wrap gap-1.5">
                    {skill.tools.map((toolName) => (
                      <Badge key={toolName} tone="neutral" className="font-mono text-[0.625rem]">
                        {toolName}
                      </Badge>
                    ))}
                  </div>
                </article>
              );
            })}
          </div>
          <p className="mt-3 text-xs text-muted">
            Agent mode enables every built-in skill at once and lets the model chain up to 12 tool
            steps on paid plans (6 on Free).
          </p>
        </section>

        <section>
          <h2 className="label mb-3">Custom skills</h2>
          <SkillsManager skills={(skills ?? []) as Skill[]} />
        </section>
      </div>
    </div>
  );
}
