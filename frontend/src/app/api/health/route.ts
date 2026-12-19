import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_URL || "https://nutrition-care.onrender.com"
).replace(/\/+$/, "");

export async function GET() {
  try {
    const res = await fetch(`${API_BASE_URL}/health`, {
      method: "GET",
      cache: "no-store",
      signal: AbortSignal.timeout(55_000),
    });

    return NextResponse.json(
      { ok: res.ok, status: res.status },
      { status: res.ok ? 200 : res.status }
    );
  } catch {
    return NextResponse.json({ ok: false, status: 503 }, { status: 503 });
  }
}