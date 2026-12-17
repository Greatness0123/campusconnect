-- =========================================================
-- Campus Prints - Supabase Database & Storage Setup
-- =========================================================

-- 1. Device Sessions Table
-- Stores user identity linked to their device session ID
CREATE TABLE IF NOT EXISTS public.device_sessions (
    device_id TEXT PRIMARY KEY,
    user_name TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    last_active_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2. Orders Table
CREATE TABLE IF NOT EXISTS public.orders (
    id TEXT PRIMARY KEY,
    customer_name TEXT NOT NULL,
    device_id TEXT,
    status TEXT NOT NULL DEFAULT 'New', -- 'New', 'Printing', 'Ready', 'Completed'
    total_amount NUMERIC NOT NULL DEFAULT 0,
    pickup_area TEXT NOT NULL,
    pickup_location TEXT NOT NULL,
    print_mode TEXT NOT NULL,
    sides TEXT NOT NULL,
    stapling TEXT NOT NULL,
    binding TEXT NOT NULL,
    copies INTEGER NOT NULL DEFAULT 1,
    delivery_option TEXT, -- 'standard' | 'express' (NULL = collected at the desk)
    delivery_fee NUMERIC NOT NULL DEFAULT 0, -- ₦200 for express, 0 otherwise
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE SEQUENCE IF NOT EXISTS public.order_id_sequence START WITH 1;

CREATE OR REPLACE FUNCTION public.next_order_id()
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    next_number BIGINT;
    generated_id TEXT;
BEGIN
    LOOP
        next_number := nextval('public.order_id_sequence');
        generated_id := 'CP-' || CASE
            WHEN next_number < 10000 THEN LPAD(next_number::TEXT, 4, '0')
            ELSE next_number::TEXT
        END;
        EXIT WHEN NOT EXISTS (
            SELECT 1 FROM public.orders WHERE id = generated_id
        );
    END LOOP;
    RETURN generated_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.next_order_id() TO anon, authenticated;

-- 3. Order Documents Table
CREATE TABLE IF NOT EXISTS public.order_documents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id TEXT REFERENCES public.orders(id) ON DELETE CASCADE,
    file_name TEXT NOT NULL,
    file_path TEXT NOT NULL CONSTRAINT order_documents_file_path_nonempty
        CHECK (length(btrim(file_path)) > 0),
    file_size BIGINT NOT NULL DEFAULT 0,
    total_pages INTEGER NOT NULL DEFAULT 1,
    color_pages INTEGER NOT NULL DEFAULT 0,
    bw_pages INTEGER NOT NULL DEFAULT 1,
    selected_pages TEXT DEFAULT 'all',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'order_documents_file_path_nonempty'
          AND conrelid = 'public.order_documents'::regclass
    ) THEN
        ALTER TABLE public.order_documents
            ADD CONSTRAINT order_documents_file_path_nonempty
            CHECK (length(btrim(file_path)) > 0) NOT VALID;
    END IF;
END;
$$;

-- 4. Keep-Alive Heartbeat Table
-- Pinged 3 times daily to ensure project stays active and never pauses
CREATE TABLE IF NOT EXISTS public.keep_alive (
    id SERIAL PRIMARY KEY,
    service_name TEXT NOT NULL DEFAULT 'campus-prints',
    pinged_at TIMESTAMPTZ DEFAULT NOW(),
    status TEXT DEFAULT 'ok'
);

-- Ensure a row exists for easy updates
INSERT INTO public.keep_alive (id, service_name, pinged_at, status)
VALUES (1, 'campus-prints', NOW(), 'ok')
ON CONFLICT (id) DO NOTHING;

-- 5. Enable Row Level Security (RLS)
ALTER TABLE public.device_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.keep_alive ENABLE ROW LEVEL SECURITY;

-- Anonymous public policies for customer flow (insert & read their own or all orders for demo admin)
CREATE POLICY "Public can upsert device_sessions" ON public.device_sessions
    FOR ALL USING (true) WITH CHECK (true);

CREATE POLICY "Public can insert orders" ON public.orders
    FOR INSERT WITH CHECK (true);

CREATE POLICY "Public can read orders" ON public.orders
    FOR SELECT USING (true);

CREATE POLICY "Public can update orders status" ON public.orders
    FOR UPDATE USING (true);

CREATE POLICY "Public can insert documents" ON public.order_documents
    FOR INSERT WITH CHECK (true);

CREATE POLICY "Public can read documents" ON public.order_documents
    FOR SELECT USING (true);

CREATE POLICY "Public can ping keep_alive" ON public.keep_alive
    FOR ALL USING (true) WITH CHECK (true);

-- 6. Enable Realtime on Orders Table
ALTER PUBLICATION supabase_realtime ADD TABLE public.orders;

-- 7. Supabase Storage: Create Private Bucket for print documents
-- Run this in Supabase Dashboard -> Storage -> Create new bucket 'print-documents' (Private)
-- or execute:
INSERT INTO storage.buckets (id, name, public) 
VALUES ('print-documents', 'print-documents', false)
ON CONFLICT (id) DO NOTHING;

-- Storage policies:
CREATE POLICY "Anyone can upload print documents" ON storage.objects
    FOR INSERT WITH CHECK (bucket_id = 'print-documents');

CREATE POLICY "Anyone with order access can read documents" ON storage.objects
    FOR SELECT USING (bucket_id = 'print-documents');

-- 8. Global student announcement banner
CREATE TABLE IF NOT EXISTS public.student_announcements (
    id TEXT PRIMARY KEY CHECK (id = 'global'),
    enabled BOOLEAN NOT NULL DEFAULT FALSE,
    message TEXT NOT NULL DEFAULT '',
    display_mode TEXT NOT NULL DEFAULT 'static'
        CHECK (display_mode IN ('static', 'motion')),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.student_announcements (id, enabled, message, display_mode)
VALUES ('global', FALSE, '', 'static')
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.student_announcements ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.student_announcements TO anon, authenticated;
CREATE POLICY "Public can read student announcement" ON public.student_announcements
    FOR SELECT USING (true);

-- 9. Global promo code configuration (accessed through server API routes)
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
