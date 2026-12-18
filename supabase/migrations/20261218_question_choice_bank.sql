-- Pre-converted 5-choice bank keyed by Google Drive HTML file id (drive_id)
-- Automatically merged into /api/test2/extract-questions for both worksheets and tests

create table if not exists public.question_choice_bank (
  drive_id text primary key,
  choices jsonb not null,
  answer text not null,
  original_short_answer text,
  source_book_id text,
  question_name text,
  verified boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_question_choice_bank_book
  on public.question_choice_bank (source_book_id);

notify pgrst, 'reload schema';
