-- Shared counters for rate limits, so they survive restarts and apply across instances.
-- Keys are hashed: no email address or IP address is stored.
create table if not exists rate_limits (
  key text primary key,
  hits integer not null,
  reset_at timestamptz not null
);
create index if not exists rate_limits_reset_idx on rate_limits(reset_at);
alter table rate_limits enable row level security;
