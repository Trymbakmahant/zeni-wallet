-- Apply after notes.sql. No receipt text or participant display names are indexed.
create table if not exists public.zeni_split_history (
  digest text primary key references public.zeni_note_packets(digest),
  sender text not null,
  payer text not null,
  split_id uuid not null,
  amount text not null,
  created_at timestamptz not null default now()
);
create index if not exists zeni_split_sender_time on public.zeni_split_history(sender,created_at desc);
create index if not exists zeni_split_payer_time on public.zeni_split_history(payer,created_at desc);
alter table public.zeni_split_history enable row level security;
revoke all on public.zeni_split_history from public, anon, authenticated, service_role;
grant select,insert on public.zeni_split_history to service_role;
