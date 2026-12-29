-- My 2027 redesign (12/28): sections, a look for each tile, and room for a longer statement (400 cut Becky's off).
alter table public.vision_tiles add column if not exists area text check (length(area) <= 40);
alter table public.vision_tiles add column if not exists look text not null default 'auto' check (length(look) <= 30);
alter table public.vision_boards drop constraint if exists vision_boards_statement_check;
alter table public.vision_boards add constraint vision_boards_statement_check check (length(statement) <= 1500);
