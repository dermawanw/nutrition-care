import fs from "node:fs";
import path from "node:path";
import { NutritionInstrument } from "@/components/NutritionInstrument";

const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL || "https://nutrition-care.onrender.com";

function getAvailableSamples(): string[] {
  const dir = path.join(process.cwd(), "public", "samples");
  try {
    return fs
      .readdirSync(dir)
      .filter((name) => /\.(png|jpe?g|webp)$/i.test(name))
      .sort()
      .slice(0, 4);
  } catch {
    return [];
  }
}

export default function HomePage() {
  const sampleFiles = getAvailableSamples();

  return (
    <div className="mx-auto flex min-h-screen max-w-6xl flex-col px-4 sm:px-6 lg:px-8">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-900/10 py-4">
        <a
          href="#top"
          className="text-lg font-bold tracking-tight text-[#0F172A]"
        >
          Nutrition Care
        </a>

        <nav aria-label="Navigasi utama" className="flex items-center gap-6">
          <a
            href="#metrik-model"
            className="inline-flex min-h-11 items-center text-sm font-medium text-[#475569] transition-colors duration-150 ease-out hover:text-[#0F172A]"
          >
            Evaluasi Model
          </a>
          <a
            href={`${API_BASE_URL}/docs`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center text-sm font-medium text-[#1D4ED8] transition-colors duration-150 ease-out hover:text-[#1E40AF]"
          >
            Dokumentasi API
          </a>
        </nav>
      </header>

      <main id="top" className="flex-1 py-8 sm:py-10">
        <div className="mb-8 max-w-2xl">
          <h1 className="text-3xl font-bold leading-tight tracking-[-0.025em] text-[#0F172A] sm:text-4xl">
            Estimasi kalori dan makronutrisi dari{" "}
            <span className="text-[#1D4ED8]">satu foto piring</span>
          </h1>
          <p className="mt-3 text-base leading-relaxed text-[#475569]">
            Model regresi visual EfficientNet-B0 dilatih pada 3.260 foto RGB
            overhead dari dataset Nutrition5k dan dijalankan melalui ONNX
            Runtime.
          </p>
        </div>

        <NutritionInstrument
          apiBaseUrl={API_BASE_URL}
          sampleFiles={sampleFiles}
        />

        {/* Evaluasi & Batasan Penggunaan */}
        <section
          id="metrik-model"
          aria-labelledby="judul-metrik"
          className="mt-10 grid grid-cols-1 gap-6 lg:grid-cols-12"
        >
          <div className="rounded-2xl border border-slate-900/10 bg-white p-6 shadow-xs lg:col-span-7">
            <h2
              id="judul-metrik"
              className="text-lg font-semibold tracking-tight text-[#0F172A]"
            >
              Hasil Evaluasi Test Set (506 Gambar)
            </h2>
            <p className="mt-2 text-sm text-[#475569]">
              Perbandingan tiga skenario ablasi dengan arsitektur identik
              (EfficientNet-B0, 4,01 juta parameter, bobot ONNX 15,9 MB)
            </p>

            <div className="mt-4 overflow-x-auto rounded-xl border border-slate-900/10">
              <table className="w-full min-w-[520px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-900/10 bg-[#F7F8FA] text-xs font-semibold text-[#475569]">
                    <th scope="col" className="px-4 py-3">
                      Skenario
                    </th>
                    <th scope="col" className="px-4 py-3 text-right">
                      Cal MAE
                    </th>
                    <th scope="col" className="px-4 py-3 text-right">
                      Cal R2
                    </th>
                    <th scope="col" className="px-4 py-3 text-right">
                      Pro / Fat / Carb MAE (g)
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-900/10 font-mono text-xs tabular-nums">
                  <tr className="bg-[#EFF6FF]/60 text-[#0F172A]">
                    <td className="px-4 py-3 font-sans text-sm font-semibold">
                      <span className="inline-flex items-center gap-2">
                        <span>Baseline (Pretrained + Aug)</span>
                        <span className="rounded bg-[#DBEAFE] px-2 py-1 text-xs font-medium text-[#1E40AF]">
                          Terbaik
                        </span>
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-semibold text-[#1D4ED8]">
                      54.24 kcal
                    </td>
                    <td className="px-4 py-3 text-right font-semibold">
                      0.8545
                    </td>
                    <td className="px-4 py-3 text-right">
                      5.54 / 3.82 / 5.91
                    </td>
                  </tr>
                  <tr className="text-[#0F172A]">
                    <td className="px-4 py-3 font-sans text-sm">
                      Tanpa Augmentasi (e3)
                    </td>
                    <td className="px-4 py-3 text-right">61.01 kcal</td>
                    <td className="px-4 py-3 text-right">0.8140</td>
                    <td className="px-4 py-3 text-right">
                      5.87 / 4.47 / 6.48
                    </td>
                  </tr>
                  <tr className="text-[#0F172A]">
                    <td className="px-4 py-3 font-sans text-sm">
                      From Scratch (e2)
                    </td>
                    <td className="px-4 py-3 text-right">77.78 kcal</td>
                    <td className="px-4 py-3 text-right">0.7156</td>
                    <td className="px-4 py-3 text-right">
                      8.14 / 5.85 / 9.66
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-900/10 bg-white p-6 shadow-xs lg:col-span-5">
            <h3 className="text-lg font-semibold tracking-tight text-[#0F172A]">
              Batasan Penggunaan
            </h3>
            <ul className="mt-4 space-y-4 text-sm leading-relaxed text-[#475569]">
              <li className="flex items-start gap-3">
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  className="mt-1 h-4 w-4 shrink-0 text-[#526071]"
                >
                  <path d="M12 3v18" />
                  <path d="M5 7h14" />
                  <path d="M5 7l-2 6h4l-2-6z" />
                  <path d="M19 7l-2 6h4l-2-6z" />
                </svg>
                <span>
                  Angka keluaran adalah estimasi visual, bukan pengganti
                  pengukuran gizi klinis atau timbangan makanan.
                </span>
              </li>
              <li className="flex items-start gap-3">
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  className="mt-1 h-4 w-4 shrink-0 text-[#526071]"
                >
                  <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" />
                  <circle cx="12" cy="13" r="3" />
                </svg>
                <span>
                  Akurasi paling stabil pada foto sudut atas (overhead 90°)
                  karena data latih Nutrition5k diambil dari kamera atas.
                </span>
              </li>
              <li className="flex items-start gap-3">
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  className="mt-1 h-4 w-4 shrink-0 text-[#526071]"
                >
                  <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
                  <line x1="12" y1="9" x2="12" y2="13" />
                  <line x1="12" y1="17" x2="12.01" y2="17" />
                </svg>
                <span>
                  Makanan berkuah kental, bersantan, berminyak tersembunyi, atau
                  wadah dalam cenderung memiliki kesalahan prediksi lebih tinggi.
                </span>
              </li>
            </ul>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-900/10 py-6 text-xs text-[#526071]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span>Nutrition Care (Proyek Deep Learning, Nutrition5k)</span>
          <span className="font-mono">Backend: FastAPI + ONNX Runtime</span>
        </div>
      </footer>
    </div>
  );
}