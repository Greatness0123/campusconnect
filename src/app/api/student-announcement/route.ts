import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import {
  MAX_ANNOUNCEMENT_LENGTH,
  parseAnnouncementMessages,
  serializeAnnouncementMessages,
} from "@/lib/announcement";
import { verifyCcAdminToken } from "@/lib/ccadmin-token";

export const dynamic = "force-dynamic";

const DEFAULT_ANNOUNCEMENT = {
  enabled: false,
  message: "",
  messages: [] as string[],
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

  const rawMessage = data?.message ?? "";
  return NextResponse.json({
    enabled: data?.enabled ?? false,
    message: rawMessage,
    messages: parseAnnouncementMessages(rawMessage),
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

  let body: { enabled?: unknown; message?: unknown; messages?: unknown; mode?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid announcement settings." }, { status: 400 });
  }

  const enabled = body.enabled === true;
  const mode = body.mode === "motion" ? "motion" : body.mode === "static" ? "static" : null;

  let rawMessages: string[] = [];
  if (Array.isArray(body.messages)) {
    rawMessages = body.messages
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim())
      .filter(Boolean);
  } else if (typeof body.message === "string") {
    rawMessages = parseAnnouncementMessages(body.message);
  }

  const tooLong = rawMessages.some((msg) => msg.length > MAX_ANNOUNCEMENT_LENGTH);
  if (!mode || tooLong || (enabled && rawMessages.length === 0)) {
    return NextResponse.json(
      { error: `Enter at least one message (up to ${MAX_ANNOUNCEMENT_LENGTH} characters each) and choose a display style.` },
      { status: 400 }
    );
  }

  const serializedMessage = serializeAnnouncementMessages(rawMessages);

  const database = getAdminDatabase();
  if (!database) {
    return NextResponse.json({ error: "Supabase service access is not configured." }, { status: 503 });
  }

  const { error } = await database.from("student_announcements").upsert(
    {
      id: "global",
      enabled,
      message: serializedMessage,
      display_mode: mode,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "id" }
  );

  if (error) {
    return NextResponse.json({ error: "Could not save the student announcement." }, { status: 503 });
  }

  return NextResponse.json({
    ok: true,
    enabled,
    message: serializedMessage,
    messages: rawMessages,
    mode,
  });
}
