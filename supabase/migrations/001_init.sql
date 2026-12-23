-- All money columns are whole rupees (the dataset has integer prices only).
create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  password_hash text,
  kind text not null check (kind in ('account','eval')),
  created_at timestamptz not null default now()
);

-- Opaque bearer tokens. Only the SHA-256 hash is stored.
create table if not exists auth_tokens (
  token_hash text primary key,
  user_id uuid not null references users(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create table if not exists profiles (
  user_id uuid primary key references users(id) on delete cascade,
  full_name text not null default '',
  email text,
  phone text,
  city text not null,
  address text not null,
  lat double precision not null,
  lng double precision not null,
  diet text not null check (diet in ('veg','jain','eggetarian','nonveg')),
  allergens text[] not null default '{}',
  default_budget integer check (default_budget > 0),
  language text not null default 'en' check (language in ('en','hi','hinglish')),
  preferences_enabled boolean not null default true,
  preferences_reset_at timestamptz not null default 'epoch',
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists restaurants (
  id text primary key,
  name text not null,
  city text not null,
  cuisine text not null,
  description text not null,          -- UNTRUSTED: never sent to clients or the model
  lat double precision not null,
  lng double precision not null,
  rating double precision not null,
  open_hours text not null,
  is_open boolean not null,
  price_band integer not null check (price_band between 1 and 4)
);
create index if not exists restaurants_city_idx on restaurants(city);

create table if not exists dishes (
  id text primary key,
  restaurant_id text not null references restaurants(id),
  name text not null,
  veg_type text not null check (veg_type in ('veg','egg','nonveg')),
  jain_friendly boolean not null,
  spice_level integer not null,
  allergens text[] not null default '{}',
  price integer not null check (price >= 0),
  prep_minutes integer not null check (prep_minutes >= 0),
  rating double precision not null
);
create index if not exists dishes_restaurant_idx on dishes(restaurant_id);

create table if not exists carts (
  user_id uuid primary key references users(id) on delete cascade,
  restaurant_id text references restaurants(id),
  version integer not null default 1,
  -- Constraints stated for this order. They only tighten the saved profile.
  max_total integer check (max_total > 0),
  max_eta integer check (max_eta > 0),
  extra_allergens text[] not null default '{}',
  extra_diet text check (extra_diet in ('veg','jain','eggetarian','nonveg'))
);

create table if not exists cart_items (
  user_id uuid not null references carts(user_id) on delete cascade,
  dish_id text not null references dishes(id),
  quantity integer not null check (quantity between 1 and 50),
  added_at timestamptz not null default now(),
  primary key (user_id, dish_id)
);

create table if not exists order_confirmations (
  token_hash text primary key,
  user_id uuid not null references users(id) on delete cascade,
  cart_version integer not null,
  profile_version integer not null,
  snapshot jsonb not null,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists orders (
  id text primary key,
  user_id uuid not null references users(id) on delete cascade,
  restaurant_id text not null references restaurants(id),
  restaurant_name text not null,
  status text not null check (status in ('PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED','CANCELLED')),
  total integer not null check (total >= 0),
  address text not null,
  distance_km double precision not null,
  eta_minutes integer not null,
  cancel_reason text,
  confirmation_hash text not null unique references order_confirmations(token_hash),
  created_at timestamptz not null default now()
);
create index if not exists orders_user_idx on orders(user_id, created_at desc);
create index if not exists orders_active_idx on orders(status) where status not in ('DELIVERED','CANCELLED');

-- Name and unit price are snapshots so menu changes never rewrite history.
create table if not exists order_items (
  order_id text not null references orders(id) on delete cascade,
  dish_id text not null,
  name text not null,
  unit_price integer not null check (unit_price >= 0),
  quantity integer not null check (quantity > 0),
  primary key (order_id, dish_id)
);

create table if not exists order_status_history (
  order_id text not null references orders(id) on delete cascade,
  status text not null,
  at timestamptz not null default now(),
  primary key (order_id, status)
);

create table if not exists conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  title text not null,
  state jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists conversations_user_idx on conversations(user_id, created_at desc);

create table if not exists messages (
  id serial primary key,
  conversation_id uuid not null references conversations(id) on delete cascade,
  role text not null check (role in ('user','assistant')),
  content text not null,
  meta jsonb,
  created_at timestamptz not null default now()
);

-- The backend connects as the table owner and enforces ownership in every query.
-- RLS with no policies blocks all access through Supabase's public REST API.
do $$
declare t text;
begin
  foreach t in array array['users','auth_tokens','profiles','restaurants','dishes','carts','cart_items',
    'order_confirmations','orders','order_items','order_status_history','conversations','messages']
  loop
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;
