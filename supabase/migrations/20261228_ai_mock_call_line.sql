-- Applied live 2026-12-28 as migration "ai_mock_call_line" (full SQL is in Supabase migration history).
-- Adds mock_call_settings (live=false), mock_call_codes, mock_ai_calls, mock_code_for(),
-- and an "ai" block on get_my_mock_application() that stays null until mock_call_settings.live is on.
select 1;
