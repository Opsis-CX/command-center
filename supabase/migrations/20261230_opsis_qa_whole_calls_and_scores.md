# Opsis Call QA: whole calls, new scores, Call IDs (applied to prod 12/30)
Migrations: opsis_qa_sheet_scores, opsis_qa_call_legs, opsis_qa_call_legs_by_call_id, opsis_qa_pieces, opsis_qa_whole_calls, opsis_call_qa_new_scores_and_call_ids.
- Five9 saves a new recording at every hold or transfer, all with the same session number. callqa_five9_ingest keeps only one per call.
- opsis_qa_pieces: every recording of calls that have more than one. Edge function opsis-qa-pieces transcribes the missing ones.
- opsis_qa_legs: joins recordings into one call (same Five9 Call ID, or dropped and back with the same agent within 3 minutes) and holds the Call ID.
- _oqa_parts(call): all recordings in order. _oqa_rows: one row per call.
- opsis_qa_scores: new sheet scores from edge function opsis-qa-score (source is in Supabase). ai_qa_reviews, ai_qa_fact, rankings and GarageCo are not changed.
- opsis_qa_ongoing (Becky OK'd 12/30): cron `opsis-qa-join-recordings` every 10 min runs _oqa_tick (about half a second; writes only opsis_qa_* tables). Cron `opsis-qa-score-overnight` at 3:22, 3:37 and 3:52 AM Eastern (EST) runs _oqa_score_day: last 3 days, at most 24 calls a run and $3 a day.
- opsis_qa_score_same_day (Becky OK'd 12/30): cron `opsis-qa-score-today` every 10 min runs _oqa_score_recent: scores a call 15 minutes after its last recording ends, same $3 a day limit. The overnight job catches misses.
