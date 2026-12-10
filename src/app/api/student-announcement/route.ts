import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { verifyCcAdminToken } from "@/lib/ccadmin-token";

export const dynamic = "force-dynamic";

const DEFAULT_ANNOUNCEMENT = {
  enabled: false,
  message: "",
  mode: "static" as const,
};

function getAdminDatabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) return null;
  return createClient(url, serviceRoleKey, { auth: { persistSession: false } });
}

export async function GET() {
  const database = getAdminDatabase();
  if (!database) return NextResponse.json(DEFAULT_ANNOUNCEMENT);

  const { data, error } = await database
    .from("student_announcements")
    .select("enabled, message, display_mode, updated_at")
    .eq("id", "global")
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: "Could not load the student announcement." }, { status: 503 });
  }

  return NextResponse.json({
    enabled: data?.enabled ?? false,
    message: data?.message ?? "",
    mode: data?.display_mode === "motion" ? "motion" : "static",
    updatedAt: data?.updated_at ?? null,
  });
}

export async function POST(request: Request) {
  const authorization = request.headers.get("authorization") ?? "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!verifyCcAdminToken(token)) {
    return NextResponse.json({ error: "Admin access is required." }, { status: 401 });
  }

  let body: { enabled?: unknown; message?: unknown; mode?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid announcement settings." }, { status: 400 });
  }

  const enabled = body.enabled === true;
  const message = typeof body.message === "string" ? body.message.trim() : "";
  const mode = body.mode === "motion" ? "motion" : body.mode === "static" ? "static" : null;
  if (!mode || message.length > 280 || (enabled && message.length === 0)) {
    return NextResponse.json({ error: "Enter a message up to 280 characters and choose a display style." }, { status: 400 });
  }

  const database = getAdminDatabase();
  if (!database) {
    return NextResponse.json({ error: "Supabase service access is not configured." }, { status: 503 });
  }

  const { error } = await database.from("student_announcements").upsert(
    {
      id: "global",
      enabled,
      message,
      display_mode: mode,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "id" }
  );

  if (error) {
    return NextResponse.json({ error: "Could not save the student announcement." }, { status: 503 });
  }

  return NextResponse.json({ ok: true, enabled, message, mode });
}