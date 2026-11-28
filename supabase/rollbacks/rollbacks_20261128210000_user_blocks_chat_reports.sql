-- Rollback for supabase/migrations/20261128210000_user_blocks_chat_reports.sql (run in this order):
DROP TRIGGER IF EXISTS enforce_chat_block_before_insert ON public.chat_messages;
DROP FUNCTION IF EXISTS public.enforce_chat_block();
DROP TABLE IF EXISTS public.chat_reports;
DROP TABLE IF EXISTS public.user_blocks;
DROP TABLE IF EXISTS public.account_deletion_audit;
