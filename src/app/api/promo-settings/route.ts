import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { verifyCcAdminToken } from "@/lib/ccadmin-token";

export const dynamic = "force-dynamic";

type PromoSettings = {
  enabled: boolean;
  code: string;
  discountPercent: number;
};

const DEFAULT_SETTINGS: PromoSettings = {
  enabled: false,
  code: "",
  discountPercent: 50,
};

function getAdminDatabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) return null;
  return createClient(url, serviceRoleKey, { auth: { persistSession: false } });
}

function hasAdminAccess(request: Request) {
  const authorization = request.headers.get("authorization") ?? "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  return verifyCcAdminToken(token);
}

export async function GET(request: Request) {
  const adminView = new URL(request.url).searchParams.get("admin") === "1";
  if (adminView && !hasAdminAccess(request)) {
    return NextResponse.json({ error: "Admin access is required." }, { status: 401 });
  }

  const database = getAdminDatabase();
  if (!database) {
    return NextResponse.json(adminView ? DEFAULT_SETTINGS : { enabled: false });
  }

  const { data, error } = await database
    .from("promo_settings")
    .select("enabled, code, discount_percent")
    .eq("id", "global")
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: "Could not load promo settings." }, { status: 503 });
  }

  if (!adminView) return NextResponse.json({ enabled: data?.enabled ?? false });

  return NextResponse.json({
    enabled: data?.enabled ?? false,
    code: data?.code ?? "",
    discountPercent: data?.discount_percent ?? DEFAULT_SETTINGS.discountPercent,
  });
}

export async function POST(request: Request) {
  if (!hasAdminAccess(request)) {
    return NextResponse.json({ error: "Admin access is required." }, { status: 401 });
  }

  let body: { enabled?: unknown; code?: unknown; discountPercent?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid promo settings." }, { status: 400 });
  }

  const enabled = body.enabled === true;
  const code = typeof body.code === "string" ? body.code.trim().toUpperCase() : "";
  const discountPercent = Number(body.discountPercent);
  if (
    (enabled && !/^[A-Z0-9_-]{3,32}$/.test(code)) ||
    !Number.isInteger(discountPercent) ||
    discountPercent < 1 ||
    discountPercent > 100
  ) {
    return NextResponse.json(
      { error: "Enter a 3–32 character code and a whole-number discount from 1% to 100%." },
      { status: 400 }
    );
  }

  const database = getAdminDatabase();
  if (!database) {
    return NextResponse.json({ error: "Promo settings require Supabase service access." }, { status: 503 });
  }

  const { error } = await database.from("promo_settings").upsert(
    {
      id: "global",
      enabled,
      code,
      discount_percent: discountPercent,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "id" }
  );

  if (error) {
    return NextResponse.json({ error: "Could not save promo settings." }, { status: 503 });
  }

  return NextResponse.json({ ok: true, enabled, code, discountPercent });
}