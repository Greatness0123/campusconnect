CREATE TABLE IF NOT EXISTS public.promo_settings (
    id TEXT PRIMARY KEY CHECK (id = 'global'),
    enabled BOOLEAN NOT NULL DEFAULT FALSE,
    code TEXT NOT NULL DEFAULT '',
    discount_percent INTEGER NOT NULL DEFAULT 50
        CHECK (discount_percent BETWEEN 1 AND 100),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.promo_settings (id, enabled, code, discount_percent)
VALUES ('global', FALSE, '', 50)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.promo_settings ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS promo_code TEXT,
  ADD COLUMN IF NOT EXISTS promo_discount_percent INTEGER
    CHECK (promo_discount_percent IS NULL OR promo_discount_percent BETWEEN 1 AND 100);