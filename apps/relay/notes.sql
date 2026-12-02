-- Apply once to the relay's Supabase project. No public client policies.
create table public.zeni_note_packets (
  digest text primary key check (digest ~ '^0x[0-9a-f]{64}$'),
  packet text not null check (octet_length(packet) between 1 and 16000),
  created_at timestamptz not null default now()
);
alter table public.zeni_note_packets enable row level security;
revoke all on public.zeni_note_packets from public, anon, authenticated, service_role;
grant select, insert on public.zeni_note_packets to service_role;
