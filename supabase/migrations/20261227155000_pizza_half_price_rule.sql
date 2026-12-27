-- Pricing policy is per unit. Existing restaurants retain their predefined combinations.
alter table public.unit_settings
  add column if not exists pizza_half_price_rule text not null default 'predefined'
  check (pizza_half_price_rule in ('predefined', 'average', 'highest'));

comment on column public.unit_settings.pizza_half_price_rule is
  'predefined: only registered pairs; average/highest: dynamic combinations at enabled split sizes using active flavor variant prices.';
