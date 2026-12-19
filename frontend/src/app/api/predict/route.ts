import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_URL || "https://nutrition-care.onrender.com"
).replace(/\/+$/, "");

export async function POST(request: Request) {
  try {
    const incomingForm = await request.formData();
    const file = incomingForm.get("file");

    if (!file || !(file instanceof Blob)) {
      return NextResponse.json(
        { detail: "File gambar tidak ditemukan pada permintaan." },
        { status: 400 }
      );
    }

    const upstreamForm = new FormData();
    upstreamForm.append("file", file);

    const upstreamRes = await fetch(`${API_BASE_URL}/predict`, {
      method: "POST",
      body: upstreamForm,
      cache: "no-store",
      signal: AbortSignal.timeout(55_000),
    });

    const contentType = upstreamRes.headers.get("content-type") || "";
    const isJson = contentType.includes("application/json");

    if (!upstreamRes.ok) {
      let detail = `Server mengembalikan status ${upstreamRes.status}.`;
      if (isJson) {
        try {
          const payload = (await upstreamRes.json()) as { detail?: string };
          if (payload.detail) detail = payload.detail;
        } catch {
          // Gunakan pesan default jika JSON tidak valid
        }
      }
      return NextResponse.json({ detail }, { status: upstreamRes.status });
    }

    const data = await upstreamRes.json();
    return NextResponse.json(data, { status: 200 });
  } catch (err) {
    const isTimeout =
      err instanceof DOMException &&
      (err.name === "TimeoutError" || err.name === "AbortError");

    return NextResponse.json(
      {
        detail: isTimeout
          ? "Server backend terlalu lama merespons (cold start)."
          : "Gagal menghubungi server prediksi.",
      },
      { status: isTimeout ? 504 : 502 }
    );
  }
}