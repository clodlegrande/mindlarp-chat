'use client';

import { useState } from 'react';

import { SaveBar, useSettingsSave } from '@/components/settings/settings-form';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { GATEWAY_MODELS } from '@/lib/models';
import type { ChatSettings } from '@/lib/types';

export function GenerationForm({ settings }: { settings: ChatSettings }) {
  const [model, setModel] = useState(settings.default_model);
  const [temperature, setTemperature] = useState(settings.temperature);
  const [topP, setTopP] = useState(settings.top_p);
  const [maxTokens, setMaxTokens] = useState(settings.max_tokens);
  const [systemPrompt, setSystemPrompt] = useState(settings.system_prompt);
  const { save, pending, saved, error } = useSettingsSave();

  return (
    <div className="flex max-w-xl flex-col gap-5">
      <Field
        label="Default model"
        htmlFor="default-model"
        hint="MindLarp models served through the shared gateway."
      >
        <Select id="default-model" value={model} onChange={(event) => setModel(event.target.value)}>
          {GATEWAY_MODELS.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
              {option.comingSoon ? ' — coming soon' : ''}
            </option>
          ))}
        </Select>
      </Field>

      <Field label={`Temperature — ${temperature.toFixed(1)}`} htmlFor="temperature">
        <input
          id="temperature"
          type="range"
          min={0}
          max={2}
          step={0.1}
          value={temperature}
          onChange={(event) => setTemperature(Number(event.target.value))}
          className="w-full accent-(--accent)"
        />
      </Field>

      <Field label={`Top P — ${topP.toFixed(2)}`} htmlFor="top-p">
        <input
          id="top-p"
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={topP}
          onChange={(event) => setTopP(Number(event.target.value))}
          className="w-full accent-(--accent)"
        />
      </Field>

      <Field
        label="Max output tokens"
        htmlFor="max-tokens"
        hint="Upper bound per response. The server caps this at 8192 tokens (4096 on Free)."
      >
        <Input
          id="max-tokens"
          type="number"
          min={1}
          max={8192}
          value={maxTokens}
          onChange={(event) => setMaxTokens(Number(event.target.value))}
        />
      </Field>

      <Field
        label="Global system prompt"
        htmlFor="system-prompt"
        hint="Prepended to every conversation, before project instructions."
      >
        <Textarea
          id="system-prompt"
          rows={5}
          value={systemPrompt}
          onChange={(event) => setSystemPrompt(event.target.value)}
          placeholder="You are… Always… Never…"
        />
      </Field>

      <SaveBar
        pending={pending}
        saved={saved}
        error={error}
        onSave={() =>
          void save({
            default_model: model,
            temperature,
            top_p: topP,
            max_tokens: maxTokens,
            system_prompt: systemPrompt,
          })
        }
      />
    </div>
  );
}
