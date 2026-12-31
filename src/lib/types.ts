import type { UIMessage } from 'ai';

/** Chat is plain Q&A; agent uses tools; coding is an autonomous coding agent. */
export type ChatMode = 'chat' | 'agent' | 'coding';

export type MessageStatus = 'pending' | 'streaming' | 'complete' | 'error' | 'stopped';

export type ArtifactKind = 'presentation' | 'pdf' | 'document' | 'html' | 'code';

export type Theme = 'light' | 'dark' | 'system';

export interface CatalogModel {
  id: string;
  label: string;
  contextWindow?: number;
  comingSoon?: boolean;
}

export interface ChatSettings {
  user_id: string;
  display_name: string;
  response_language: string;
  theme: Theme;
  default_model: string;
  temperature: number;
  max_tokens: number;
  top_p: number;
  system_prompt: string;
  mode: ChatMode;
  enabled_skills: string[];
  send_on_enter: boolean;
  /** Service-account flag; writable only through the service-role key. */
  role: 'user' | 'admin';
  created_at: string;
  updated_at: string;
}

export interface Project {
  id: string;
  user_id: string;
  name: string;
  description: string;
  instructions: string;
  icon: string;
  color: string;
  default_model: string;
  enabled_skills: string[];
  mode: ChatMode;
  archived: boolean;
  created_at: string;
  updated_at: string;
}

export interface ProjectFile {
  id: string;
  project_id: string;
  user_id: string;
  name: string;
  storage_path: string;
  mime_type: string;
  size_bytes: number;
  extracted_text: string;
  created_at: string;
}

export interface Conversation {
  id: string;
  user_id: string;
  project_id: string | null;
  title: string;
  provider: string;
  model: string;
  mode: ChatMode;
  enabled_skills: string[];
  pinned: boolean;
  archived: boolean;
  last_message_at: string;
  created_at: string;
  updated_at: string;
}

export interface ChatMessageMetadata {
  createdAt?: string;
  provider?: string;
  model?: string;
  status?: MessageStatus;
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  /** Notes attached as context when the message was sent. */
  notes?: { id: string; title: string }[];
}

export type ChatUIMessage = UIMessage<ChatMessageMetadata>;

export interface MessageRow {
  id: string;
  conversation_id: string;
  user_id: string;
  role: ChatUIMessage['role'];
  parts: ChatUIMessage['parts'];
  status: MessageStatus;
  provider: string;
  model: string;
  error: string;
  prompt_tokens: number;
  completion_tokens: number;
  note_ids?: string[];
  created_at: string;
}

export interface Note {
  id: string;
  user_id: string;
  title: string;
  content: string;
  folder: string;
  tags: string[];
  pinned: boolean;
  created_at: string;
  updated_at: string;
}

/** Note list/graph metadata without the (potentially large) body. */
export type NoteSummary = Omit<Note, 'user_id' | 'content'>;

export interface NoteLink {
  id: string;
  source_note_id: string;
  target_note_id: string | null;
  target_title: string;
}

export interface NoteGraphNode {
  id: string;
  title: string;
  folder: string;
}

export interface NoteGraphEdge {
  source: string;
  target: string;
}

export interface Skill {
  id: string;
  user_id: string;
  name: string;
  description: string;
  instructions: string;
  enabled: boolean;
  created_at: string;
  updated_at: string;
}

export interface Artifact {
  id: string;
  user_id: string;
  conversation_id: string | null;
  message_id: string | null;
  kind: ArtifactKind;
  title: string;
  storage_path: string;
  mime_type: string;
  size_bytes: number;
  meta: Record<string, unknown>;
  created_at: string;
}

export interface UsageEvent {
  id: number | string;
  user_id: string;
  conversation_id: string | null;
  provider: string;
  model: string;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  latency_ms: number;
  agent_mode: boolean;
  mode: ChatMode;
  skills: string[];
  status: string;
  created_at: string;
}

export interface ArtifactToolOutput {
  artifactId: string;
  kind: ArtifactKind;
  title: string;
  url: string;
  previewUrl?: string;
  sizeBytes: number;
  meta?: Record<string, unknown>;
}
