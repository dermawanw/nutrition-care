import { NextResponse } from "next/server";

const BACKEND_URL =
  process.env.NEXT_PUBLIC_API_URL || "https://nutrition-care.onrender.com";

export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const upstream = await fetch(`${BACKEND_URL}/predict`, {
      method: "POST",
      body: formData,
    });

    const bodyText = await upstream.text();
    return new NextResponse(bodyText, {
      status: upstream.status,
      headers: {
        "Content-Type":
          upstream.headers.get("Content-Type") || "application/json",
      },
    });
  } catch (err) {
    return NextResponse.json(
      {
        detail:
          err instanceof Error
            ? `Gagal menghubungi backend: ${err.message}`
            : "Gagal menghubungi server prediksi.",
      },
      { status: 502 }
    );
  }
}