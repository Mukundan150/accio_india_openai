-- Allergies a user declared that the catalogue records nothing about. While any are listed, no order can be
-- built or placed. Emptying the cart keeps them; only the user can remove them.
alter table carts add column if not exists unverified_allergies text[] not null default '{}';
