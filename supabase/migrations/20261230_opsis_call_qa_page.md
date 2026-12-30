Applied in Supabase as `opsis_call_qa_page` plus two follow-up replacements of `_oqa_type` and `_oqa_rows` (12/30).
Functions: opsis_qa_home, opsis_qa_calls, opsis_qa_call, opsis_qa_change_answer, opsis_qa_sheet_get, opsis_qa_sheet_save (helpers _oqa_ok, _oqa_type, _oqa_rows, _oqa_client).
Tables: opsis_qa_sheet (the new score sheet, status draft = scores nothing), opsis_qa_sheet_log.
Only Opsis CX's own Five9 calls (client 9726e6eb). Nothing shared with CallQA.jsx or the GarageCo portal.
