-- =====================================================================
-- Ангийн цэвэр байдлын бүртгэл — Supabase тохиргоо
-- Supabase → SQL Editor → New query → бүгдийг paste хийж ЗӨВХӨН НЭГ УДАА Run.
-- =====================================================================

-- 1. Хүснэгт ----------------------------------------------------------
create table if not exists public.submissions (
  id               uuid primary key default gen_random_uuid(),
  created_at       timestamptz not null default now(),          -- СЕРВЕРИЙН цаг (клиент өөрчилж чадахгүй)
  class_name       text not null check (class_name ~ '^[1-4]-[1-4]$'),
  student_name     text not null check (char_length(student_name) between 1 and 60),
  student_username text not null check (char_length(student_username) between 3 and 32),
  image_url        text not null,
  hash             text not null unique,                        -- давхар зураг илгээхээс сэргийлнэ
  status           text not null default 'pending'
                   check (status in ('pending', 'approved', 'returned')),
  checks           text[] not null default '{}',
  comment          text not null default '' check (char_length(comment) <= 300),
  reviewed_at      timestamptz,
  reviewed_by      text
);
create index if not exists submissions_created_idx on public.submissions (created_at desc);
create index if not exists submissions_user_idx    on public.submissions (student_username);

-- 2. Row Level Security -----------------------------------------------
-- Апп одоогоор Supabase Auth ашигладаггүй тул бүх хүсэлт `anon` эрхээр ирнэ.
alter table public.submissions enable row level security;

create policy "anon: унших" on public.submissions
  for select to anon using (true);

-- Зөвхөн «хүлээгдэж буй» төлөвтэй шинэ мөр нэмж болно
create policy "anon: илгээх" on public.submissions
  for insert to anon
  with check (status = 'pending' and reviewed_at is null and reviewed_by is null);

-- Зөвхөн хүлээгдэж буй мөрийг НЭГ УДАА шийдэж болно (шийдсэн мөрийг дахин өөрчлөхгүй)
create policy "anon: шалгах" on public.submissions
  for update to anon
  using (status = 'pending')
  with check (status in ('approved', 'returned'));

-- DELETE policy байхгүй → устгах боломжгүй.
-- Багана түвшинд: зураг, нэр, анги зэргийг UPDATE хийж болохгүй
revoke update on public.submissions from anon;
grant  update (status, checks, comment, reviewed_at, reviewed_by) on public.submissions to anon;

-- 3. Realtime (багшийн дэлгэц автоматаар шинэчлэгдэнэ) ------------------
alter publication supabase_realtime add table public.submissions;

-- 4. Зургийн сан (Storage) --------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', true, 2097152, array['image/jpeg'])   -- 2 MB, зөвхөн JPEG
on conflict (id) do nothing;

create policy "anon: зураг байршуулах" on storage.objects
  for insert to anon with check (bucket_id = 'photos');
-- (Bucket public тул зураг URL-аар нээгдэнэ; устгах/дарж бичих policy байхгүй.)
