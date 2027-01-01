/** Shared server-side resource ceilings. Keep in sync with DB constraints. */

export const MAX_OUTPUT_TOKENS = Number(process.env.INFERENCE_MAX_OUTPUT_TOKENS || 8192);

export const MAX_SYSTEM_PROMPT_CHARS = 16_000;
export const MAX_SKILL_NAME_CHARS = 80;
export const MAX_SKILL_DESCRIPTION_CHARS = 2_000;
export const MAX_SKILL_INSTRUCTIONS_CHARS = 16_000;
export const MAX_ENABLED_SKILLS = 20;

export const MAX_PROJECT_NAME_CHARS = 120;
export const MAX_PROJECT_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_PROJECT_FILE_EXTRACTED_CHARS = 50_000;
export const MAX_PROJECT_FILES_PER_USER = 50;
export const MAX_PROJECT_FILES_TOTAL_BYTES = 100 * 1024 * 1024;
export const MAX_PROJECT_FILE_NAME_CHARS = 200;
export const MAX_PROJECT_DESCRIPTION_CHARS = 2_000;
export const MAX_PROJECT_INSTRUCTIONS_CHARS = 16_000;
export const MAX_PROJECT_ICON_CHARS = 40;
export const MAX_PROJECT_COLOR_CHARS = 40;
export const MAX_NOTE_TITLE_CHARS = 200;
export const MAX_NOTE_CONTENT_CHARS = 100_000;
export const MAX_NOTE_FOLDER_CHARS = 120;
export const MAX_NOTE_TAGS = 20;
export const MAX_NOTE_TAG_CHARS = 50;
export const MAX_NOTES_PER_USER = 500;
export const MAX_SELECTED_NOTES = 8;
export const MAX_NOTE_CONTEXT_CHARS = 40_000;
export const MAX_DISPLAY_NAME_CHARS = 80;
export const MAX_TITLE_CHARS = 120;
export const MAX_EXPORT_ROWS = 100_000;
export const MAX_ADMIN_USERS = 2_000;
export const MAX_ADMIN_AUDIT_ROWS = 100;

export const MAX_HISTORY_MESSAGES = 200;
export const MAX_PROMPT_HISTORY_CHARS = 400_000;
export const MAX_CHAT_BODY_BYTES = 32 * 1024 * 1024;
export const MAX_WEBHOOK_BODY_BYTES = 64 * 1024;
export const MAX_ATTACHMENT_TOTAL_BYTES = 20 * 1024 * 1024;

export const ADMIN_SESSION_MAX_AGE_SECONDS = 12 * 60 * 60;
