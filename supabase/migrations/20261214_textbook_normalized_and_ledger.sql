-- Normalized Published Textbooks, Assignments, Student Question Ledger & Exam Paper Category

-- 1. Published Textbooks (1 row per book: units & items separated for lightweight summary queries)
create table if not exists public.published_textbooks (
  id text primary key,
  title text not null,
  description text not null default '',
  grade_tag text not null default '공통',
  publish_mode text not null default 'selective',
  source_books jsonb not null default '[]'::jsonb,
  units jsonb not null default '[]'::jsonb,
  items jsonb not null default '[]'::jsonb,
  unit_count integer not null default 0,
  item_count integer not null default 0,
  max_depth integer not null default 2,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_published_textbooks_created_at
  on public.published_textbooks (created_at desc);

-- 2. Textbook Assignments (indexed by student_id)
create table if not exists public.textbook_assignments (
  id text primary key,
  published_textbook_id text not null references public.published_textbooks(id) on delete cascade,
  student_id text not null,
  student_name text not null default '',
  student_grade text not null default '미지정',
  assigned_by text,
  assigned_at timestamptz not null default now(),
  note text not null default '',
  unique (published_textbook_id, student_id)
);

create index if not exists idx_textbook_assignments_student
  on public.textbook_assignments (student_id);

-- 3. Student Question Ledger (cross-DB unified per-student, per-problem solve history)
create table if not exists public.student_question_ledger (
  student_id text not null,
  canonical_key text not null,
  correct_count integer not null default 0,
  wrong_count integer not null default 0,
  last_is_correct boolean,
  last_solved_at timestamptz,
  recent_events jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (student_id, canonical_key)
);

create index if not exists idx_student_question_ledger_student
  on public.student_question_ledger (student_id);

create table if not exists public.student_question_ledger_meta (
  student_id text primary key,
  backfilled_at timestamptz,
  last_event_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 4. Distinguish Test vs Worksheet inside exam_papers (shares Treasure Hunt engine)
alter table public.exam_papers
  add column if not exists paper_category text not null default 'test';

create index if not exists idx_exam_papers_paper_category
  on public.exam_papers (paper_category);

-- 5. Migrate any existing legacy JSON blobs in exam_library into normalized tables (idempotent)
do $$
declare
  books_json jsonb;
  assigns_json jsonb;
  book_item jsonb;
  assign_item jsonb;
begin
  select (file_data::jsonb)->'publishedTextbooks' into books_json
  from public.exam_library
  where drive_id = 'published_textbooks_list_data'
  limit 1;

  if books_json is not null and jsonb_typeof(books_json) = 'array' then
    for book_item in select * from jsonb_array_elements(books_json) loop
      insert into public.published_textbooks (
        id, title, description, grade_tag, publish_mode, source_books,
        units, items, unit_count, item_count, max_depth, created_at, updated_at
      )
      values (
        book_item->>'id',
        coalesce(book_item->>'title', '교재'),
        coalesce(book_item->>'description', ''),
        coalesce(book_item->>'grade_tag', '공통'),
        coalesce(book_item->>'publish_mode', 'selective'),
        coalesce(book_item->'source_books', '[]'::jsonb),
        coalesce(book_item->'units', '[]'::jsonb),
        coalesce(book_item->'items', '[]'::jsonb),
        coalesce(jsonb_array_length(coalesce(book_item->'units', '[]'::jsonb)), 0),
        coalesce(jsonb_array_length(coalesce(book_item->'items', '[]'::jsonb)), 0),
        coalesce((book_item->>'max_depth')::integer, 2),
        coalesce((book_item->>'created_at')::timestamptz, now()),
        coalesce((book_item->>'updated_at')::timestamptz, now())
      )
      on conflict (id) do nothing;
    end loop;
  end if;

  select (file_data::jsonb)->'assignments' into assigns_json
  from public.exam_library
  where drive_id = 'textbook_assignments_data'
  limit 1;

  if assigns_json is not null and jsonb_typeof(assigns_json) = 'array' then
    for assign_item in select * from jsonb_array_elements(assigns_json) loop
      if exists (select 1 from public.published_textbooks where id = assign_item->>'published_textbook_id') then
        insert into public.textbook_assignments (
          id, published_textbook_id, student_id, student_name, student_grade, assigned_by, assigned_at, note
        )
        values (
          assign_item->>'id',
          assign_item->>'published_textbook_id',
          assign_item->>'student_id',
          coalesce(assign_item->>'student_name', ''),
          coalesce(assign_item->>'student_grade', '미지정'),
          assign_item->>'assigned_by',
          coalesce((assign_item->>'assigned_at')::timestamptz, now()),
          coalesce(assign_item->>'note', '')
        )
        on conflict (published_textbook_id, student_id) do nothing;
      end if;
    end loop;
  end if;
end $$;

notify pgrst, 'reload schema';
