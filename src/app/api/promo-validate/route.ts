import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

function getAdminDatabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) return null;
  return createClient(url, serviceRoleKey, { auth: { persistSession: false } });
}

export async function POST(request: Request) {
  let body: { code?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Enter a promo code to apply." }, { status: 400 });
  }

  const code = typeof body.code === "string" ? body.code.trim().toUpperCase() : "";
  if (!code || code.length > 32) {
    return NextResponse.json({ error: "Enter a valid promo code." }, { status: 400 });
  }

  const database = getAdminDatabase();
  if (!database) {
    return NextResponse.json({ error: "Promo validation is temporarily unavailable." }, { status: 503 });
  }

  const { data, error } = await database
    .from("promo_settings")
    .select("enabled, code, discount_percent")
    .eq("id", "global")
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: "Promo validation is temporarily unavailable." }, { status: 503 });
  }

  if (!data?.enabled || code !== data.code) {
    return NextResponse.json({ error: "That promo code is invalid or inactive." }, { status: 400 });
  }

  return NextResponse.json({ valid: true, discountPercent: data.discount_percent });
}