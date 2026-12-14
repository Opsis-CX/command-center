-- Applied live 12/14 (Becky couldn't disposition a list call that never went out).
-- dialer_disposition_v2: when the agent has no dial_attempts row for the contact, the contact goes back to its list
-- (pending, unlocked) instead of raising "Place the call before saving a disposition." Old definition in qa_fn_backup.
-- See the live function for the full body.
select 1;
