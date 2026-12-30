Applied in Supabase as `five9_skill_auto_switch` and `five9_skill_auto_on` (12/30).
Tables five9_skill_settings (mode auto/alert/off), five9_skill_runs (history), column five9_skill_rules.wanted; function five9_skill_due();
schedule five9-skill-switch (every minute) calls the five9-skills function. five9_skill_watch() only sends ahead-of-time alerts when mode = 'alert'.
