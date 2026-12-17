-- Each user's own F1 to F12 keys (core review, Dec 2026): { "F1": "appointment", ... }; null = clinic defaults (CORE "Function keys").
ALTER TABLE "app_user" ADD COLUMN IF NOT EXISTS "function_keys" jsonb;
