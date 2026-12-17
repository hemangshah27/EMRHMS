-- Arranged boxes (Dec 2026): each user's own layout of the boxes on each screen.
ALTER TABLE "app_user" ADD COLUMN IF NOT EXISTS "layouts" jsonb;
