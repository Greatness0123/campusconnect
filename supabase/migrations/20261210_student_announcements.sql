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

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'student_announcements'
          AND policyname = 'Public can read student announcement'
    ) THEN
        CREATE POLICY "Public can read student announcement"
            ON public.student_announcements
            FOR SELECT USING (true);
    END IF;
END;
$$;