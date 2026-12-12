"use client";

import { ChangeEvent, DragEvent, useEffect, useRef, useState } from "react";

interface NutritionResult {
  calories: number;
  protein: number;
  fat: number;
  carb: number;
}

interface NutritionInstrumentProps {
  apiBaseUrl: string;
  sampleFiles: string[];
}

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const RING_RADIUS = 68;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function NutritionInstrument({
  apiBaseUrl,
  sampleFiles,
}: NutritionInstrumentProps) {
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [activeSample, setActiveSample] = useState<string | null>(null);
  const [result, setResult] = useState<NutritionResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [copied, setCopied] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  useEffect(() => {
    if (!isLoading) {
      setElapsedSec(0);
      return;
    }
    const timer = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isLoading]);

  function selectFile(nextFile: File, sampleName: string | null = null) {
    if (!ALLOWED_TYPES.has(nextFile.type)) {
      setError("Format tidak didukung. Gunakan file JPG, PNG, atau WebP.");
      return;
    }
    if (nextFile.size > MAX_FILE_BYTES) {
      setError("Ukuran file melebihi batas 10 MB. Pilih foto dengan ukuran lebih kecil.");
      return;
    }

    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(nextFile);
    setPreviewUrl(URL.createObjectURL(nextFile));
    setActiveSample(sampleName);
    setResult(null);
    setError(null);
    setCopied(false);
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const picked = event.target.files?.[0];
    if (picked) selectFile(picked, null);
  }

  function handleDrop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    setIsDragging(false);
    const dropped = event.dataTransfer.files?.[0];
    if (dropped) selectFile(dropped, null);
  }

  async function handleSelectSample(filename: string) {
    setError(null);
    try {
      const response = await fetch(`/samples/${encodeURIComponent(filename)}`);
      if (!response.ok) {
        throw new Error("Gagal memuat file sampel dari folder public/samples.");
      }
      const blob = await response.blob();
      const mime = blob.type || "image/png";
      const sampleFile = new File([blob], filename, { type: mime });
      selectFile(sampleFile, filename);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Gagal memuat foto sampel."
      );
    }
  }

  async function handleAnalyze() {
    if (!file || isLoading) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsLoading(true);
    setError(null);
    setCopied(false);

    const formData = new FormData();
    formData.append("file", file);

    try {
      const res = await fetch(`${apiBaseUrl}/predict`, {
        method: "POST",
        body: formData,
        signal: controller.signal,
      });

      if (!res.ok) {
        let detail = `Server mengembalikan status ${res.status}.`;
        try {
          const payload = (await res.json()) as { detail?: string };
          if (payload.detail) detail = payload.detail;
        } catch {
          // Gunakan pesan status bawaan bila respons bukan JSON
        }
        throw new Error(detail);
      }

      const data = (await res.json()) as NutritionResult;
      setResult(data);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        setError("Permintaan dibatalkan. Klik Analisis Foto untuk mencoba lagi.");
      } else {
        setError(
          err instanceof Error
            ? err.message
            : "Tidak dapat terhubung ke server prediksi."
        );
      }
    } finally {
      setIsLoading(false);
      abortRef.current = null;
    }
  }

  function handleCancel() {
    abortRef.current?.abort();
  }

  function handleReset() {
    abortRef.current?.abort();
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(null);
    setPreviewUrl(null);
    setActiveSample(null);
    setResult(null);
    setError(null);
    setCopied(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  async function handleCopyJson() {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(result, null, 2));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Gagal menyalin ke clipboard di browser ini.");
    }
  }

  const macroEnergy = result
    ? {
        proteinKcal: result.protein * 4,
        fatKcal: result.fat * 9,
        carbKcal: result.carb * 4,
      }
    : null;

  const totalMacroKcal = macroEnergy
    ? macroEnergy.proteinKcal + macroEnergy.fatKcal + macroEnergy.carbKcal
    : 0;

  const ratios =
    macroEnergy && totalMacroKcal > 0
      ? {
          protein: macroEnergy.proteinKcal / totalMacroKcal,
          fat: macroEnergy.fatKcal / totalMacroKcal,
          carb: macroEnergy.carbKcal / totalMacroKcal,
        }
      : null;

  const shares = ratios
    ? (() => {
        const protein = Math.round(ratios.protein * 100);
        const fat = Math.round(ratios.fat * 100);
        const carb = Math.max(0, 100 - protein - fat);
        return { protein, fat, carb };
      })()
    : null;

  const ringSegments = ratios
    ? (() => {
        const proteinLen = ratios.protein * RING_CIRCUMFERENCE;
        const fatLen = ratios.fat * RING_CIRCUMFERENCE;
        const carbLen = ratios.carb * RING_CIRCUMFERENCE;
        return {
          proteinLen,
          fatLen,
          carbLen,
          fatOffset: -proteinLen,
          carbOffset: -(proteinLen + fatLen),
        };
      })()
    : null;

  const macroRows = [
    {
      label: "Protein",
      value: result ? `${result.protein.toFixed(2)} g` : "---",
      share: shares ? `${shares.protein}%` : null,
      widthPct: shares ? shares.protein : 0,
      colorClass: "bg-[#15803D]",
    },
    {
      label: "Lemak Total",
      value: result ? `${result.fat.toFixed(2)} g` : "---",
      share: shares ? `${shares.fat}%` : null,
      widthPct: shares ? shares.fat : 0,
      colorClass: "bg-[#D97706]",
    },
    {
      label: "Karbohidrat",
      value: result ? `${result.carb.toFixed(2)} g` : "---",
      share: shares ? `${shares.carb}%` : null,
      widthPct: shares ? shares.carb : 0,
      colorClass: "bg-[#1D4ED8]",
    },
  ];

  return (
    <section
      aria-label="Instrumen estimasi nutrisi"
      className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-stretch"
    >
      {/* Kartu kiri: Input foto spesimen */}
      <div className="lg:col-span-7">
        <div className="flex h-full flex-col rounded-2xl border border-slate-900/10 bg-white p-6 shadow-xs">
          <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-lg font-semibold tracking-tight text-[#0F172A]">
              Foto Piring Makanan
            </h2>
            <span className="font-mono text-xs tabular-nums text-[#526071]">
              {file
                ? `${file.name} (${formatBytes(file.size)})`
                : "JPG / PNG / WebP, maks. 10 MB"}
            </span>
          </div>

          <input
            ref={fileInputRef}
            id="plate-upload"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={handleFileChange}
            className="sr-only"
          />

          {!previewUrl ? (
            <label
              htmlFor="plate-upload"
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              className={`relative flex aspect-[4/3] w-full cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed p-6 text-center transition-colors duration-150 ease-out focus-within:ring-2 focus-within:ring-[#1D4ED8] ${
                isDragging
                  ? "border-[#1D4ED8] bg-[#EFF6FF]"
                  : "border-slate-900/20 bg-[#F7F8FA] hover:border-slate-900/35 hover:bg-[#F1F3F6]"
              }`}
            >
              {/* Signature: Penanda sudut kamera 90 derajat */}
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-4 left-4 h-4 w-4 border-t-2 border-l-2 border-slate-900/25"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-4 right-4 h-4 w-4 border-t-2 border-r-2 border-slate-900/25"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute bottom-4 left-4 h-4 w-4 border-b-2 border-l-2 border-slate-900/25"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute bottom-4 right-4 h-4 w-4 border-b-2 border-r-2 border-slate-900/25"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-4 right-10 font-mono text-xs tabular-nums text-[#526071]"
              >
                90°
              </span>

              <svg
                width="32"
                height="32"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className="mb-3 text-[#475569]"
              >
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="17 8 12 3 7 8" />
                <line x1="12" y1="3" x2="12" y2="15" />
              </svg>
              <span className="text-sm font-semibold text-[#0F172A]">
                Pilih Foto Makanan atau Tarik ke Sini
              </span>
              <span className="mt-2 max-w-sm text-sm text-[#475569]">
                Gunakan foto piring tegak lurus dari atas (overhead) dengan
                pencahayaan merata agar sesuai distribusi data latih.
              </span>
            </label>
          ) : (
            <div className="relative aspect-[4/3] w-full overflow-hidden rounded-xl border border-slate-900/10 bg-[#F1F3F6]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={previewUrl}
                alt={file ? `Pratinjau foto ${file.name}` : "Pratinjau makanan"}
                width={640}
                height={480}
                fetchPriority="high"
                className="h-full w-full object-contain"
              />
              {/* Signature: Penanda sudut bidik 90 derajat tipis */}
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-3 left-3 h-4 w-4 border-t-2 border-l-2 border-slate-900/35"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-3 right-3 h-4 w-4 border-t-2 border-r-2 border-slate-900/35"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute bottom-3 left-3 h-4 w-4 border-b-2 border-l-2 border-slate-900/35"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute bottom-3 right-3 h-4 w-4 border-b-2 border-r-2 border-slate-900/35"
              />
            </div>
          )}

          {/* Tombol aksi utama */}
          <div className="mt-4 flex flex-wrap items-center gap-3">
            {!previewUrl ? (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white transition-colors duration-150 ease-out hover:bg-[#1E40AF] active:bg-[#1E3A8A]"
              >
                Pilih Foto Makanan
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={handleAnalyze}
                  disabled={isLoading}
                  aria-busy={isLoading}
                  className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white transition-colors duration-150 ease-out hover:bg-[#1E40AF] active:bg-[#1E3A8A] disabled:cursor-not-allowed disabled:bg-[#94A3B8] disabled:text-white"
                >
                  <span className="font-mono tabular-nums">
                    {isLoading
                      ? `Memproses (${elapsedSec} dtk)`
                      : "Analisis Foto"}
                  </span>
                </button>

                {isLoading ? (
                  <button
                    type="button"
                    onClick={handleCancel}
                    className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-slate-900/15 bg-white px-4 py-2 text-sm font-medium text-[#0F172A] transition-colors duration-150 ease-out hover:bg-[#F1F3F6] active:bg-[#E2E6EC]"
                  >
                    Batalkan
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-slate-900/15 bg-white px-4 py-2 text-sm font-medium text-[#0F172A] transition-colors duration-150 ease-out hover:bg-[#F1F3F6] active:bg-[#E2E6EC]"
                    >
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
                        className="h-4 w-4 shrink-0 text-[#475569]"
                      >
                        <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                        <path d="M3 3v5h5" />
                        <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
                        <path d="M16 16h5v5" />
                      </svg>
                      Ganti Foto
                    </button>
                    <button
                      type="button"
                      onClick={handleReset}
                      className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-slate-900/10 bg-transparent px-4 py-2 text-sm font-medium text-[#475569] transition-colors duration-150 ease-out hover:border-slate-900/20 hover:bg-[#F1F3F6] hover:text-[#0F172A]"
                    >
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
                        className="h-4 w-4 shrink-0 text-[#526071]"
                      >
                        <path d="M3 6h18" />
                        <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
                        <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                      </svg>
                      Hapus
                    </button>
                  </>
                )}
              </>
            )}
          </div>

          {/* Sampel uji dari public/samples */}
          {sampleFiles.length > 0 && (
            <div className="mt-6 border-t border-slate-900/10 pt-4">
              <p className="mb-3 text-xs font-medium text-[#526071]">
                Uji cepat dengan foto sampel test set
              </p>
              <div className="flex flex-wrap gap-2">
                {sampleFiles.map((name, idx) => {
                  const isSelected = activeSample === name;
                  return (
                    <button
                      key={name}
                      type="button"
                      disabled={isLoading}
                      onClick={() => handleSelectSample(name)}
                      className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition-colors duration-150 ease-out disabled:cursor-not-allowed disabled:opacity-50 ${
                        isSelected
                          ? "border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]"
                          : "border-slate-900/10 bg-[#F7F8FA] text-[#0F172A] hover:border-slate-900/25 hover:bg-[#F1F3F6]"
                      }`}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={`/samples/${encodeURIComponent(name)}`}
                        alt=""
                        width={24}
                        height={24}
                        className="h-6 w-6 rounded object-cover"
                      />
                      <span>Sampel {idx + 1}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Kartu kanan: Estimasi Nilai Gizi */}
      <div className="lg:col-span-5">
        <div
          aria-live="polite"
          className="flex h-full flex-col rounded-2xl border border-slate-900/10 bg-white p-6 shadow-xs"
        >
          <div className="mb-4 border-b border-slate-900/10 pb-4">
            <h2 className="text-lg font-semibold tracking-tight text-[#0F172A]">
              Estimasi Nilai Gizi
            </h2>
            <p className="mt-1 text-xs text-[#526071]">
              Per 1 porsi foto (EfficientNet-B0 ONNX)
            </p>
          </div>

          {/* Error state */}
          {error && (
            <div
              role="alert"
              className="mb-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-4 text-sm text-[#991B1B]"
            >
              <p className="font-semibold">Analisis gagal</p>
              <p className="mt-1 text-xs leading-relaxed">{error}</p>
              {file && (
                <button
                  type="button"
                  onClick={handleAnalyze}
                  className="mt-3 inline-flex min-h-11 cursor-pointer items-center rounded-lg border border-[#DC2626] bg-white px-4 py-2 text-xs font-semibold text-[#991B1B] transition-colors duration-150 ease-out hover:bg-[#FEE2E2]"
                >
                  Coba Lagi
                </button>
              )}
            </div>
          )}

          {/* Loading state */}
          {isLoading && (
            <div className="mb-4 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] p-4 text-sm text-[#1E3A8A]">
              <p className="font-semibold font-mono tabular-nums">
                Menghitung estimasi nutrisi ({elapsedSec} dtk)
              </p>
              <p className="mt-1 text-xs leading-relaxed text-[#1E40AF]">
                {elapsedSec >= 5
                  ? "Server Render Free sedang bangun dari mode tidur (cold start). Permintaan pertama setelah tidak aktif biasanya memerlukan sekitar 50 detik."
                  : "Mengirim foto ke endpoint /predict dan menjalankan inferensi CPU."}
              </p>
            </div>
          )}

          {/* Momen 2: Cincin Radial Kalori */}
          <div className="flex flex-col items-center py-4">
            <div className="relative flex h-44 w-44 items-center justify-center">
              <svg
                width="168"
                height="168"
                viewBox="0 0 168 168"
                className="-rotate-90"
                aria-hidden="true"
              >
                <circle
                  cx="84"
                  cy="84"
                  r={RING_RADIUS}
                  fill="none"
                  stroke="#E2E6EC"
                  strokeWidth="12"
                />
                {ringSegments && (
                  <>
                    <circle
                      cx="84"
                      cy="84"
                      r={RING_RADIUS}
                      fill="none"
                      stroke="#15803D"
                      strokeWidth="12"
                      strokeDasharray={`${ringSegments.proteinLen} ${RING_CIRCUMFERENCE}`}
                      strokeDashoffset={0}
                      className="transition-all duration-300 ease-out"
                    />
                    <circle
                      cx="84"
                      cy="84"
                      r={RING_RADIUS}
                      fill="none"
                      stroke="#D97706"
                      strokeWidth="12"
                      strokeDasharray={`${ringSegments.fatLen} ${RING_CIRCUMFERENCE}`}
                      strokeDashoffset={ringSegments.fatOffset}
                      className="transition-all duration-300 ease-out"
                    />
                    <circle
                      cx="84"
                      cy="84"
                      r={RING_RADIUS}
                      fill="none"
                      stroke="#1D4ED8"
                      strokeWidth="12"
                      strokeDasharray={`${ringSegments.carbLen} ${RING_CIRCUMFERENCE}`}
                      strokeDashoffset={ringSegments.carbOffset}
                      className="transition-all duration-300 ease-out"
                    />
                  </>
                )}
              </svg>

              <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                <span className="text-xs font-medium text-[#526071]">
                  Energi Total
                </span>
                <span className="mt-1 font-mono text-3xl font-semibold tabular-nums tracking-tight text-[#0F172A]">
                  {result ? result.calories.toFixed(1) : "---"}
                </span>
                <span className="font-mono text-xs text-[#526071]">kcal</span>
              </div>
            </div>
          </div>

          {/* Rincian & Bar Proporsi Makronutrisi */}
          <div className="mt-2 space-y-4 border-t border-slate-900/10 pt-4">
            {macroRows.map((macro) => (
              <div key={macro.label}>
                <div className="mb-2 flex items-baseline justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-sm font-medium text-[#0F172A]">
                    <span
                      className={`h-2 w-2 rounded-full ${macro.colorClass}`}
                      aria-hidden="true"
                    />
                    {macro.label}
                  </span>
                  <div className="flex items-baseline gap-3 font-mono tabular-nums">
                    <span className="text-sm font-semibold text-[#0F172A]">
                      {macro.value}
                    </span>
                    {macro.share && (
                      <span className="w-10 text-right text-xs text-[#526071]">
                        {macro.share}
                      </span>
                    )}
                  </div>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-[#E2E6EC]">
                  <div
                    style={{ width: `${macro.widthPct}%` }}
                    className={`h-full rounded-full transition-all duration-300 ease-out ${macro.colorClass}`}
                  />
                </div>
              </div>
            ))}
          </div>

          {/* Status bawah atau aksi hasil */}
          <div className="mt-auto pt-6">
            {result ? (
              <div className="border-t border-slate-900/10 pt-4">
                <p className="mb-3 text-xs text-[#526071]">
                  Persentase dihitung dari proporsi energi makro (4 / 9 / 4 kcal
                  per gram)
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleCopyJson}
                    className="inline-flex min-h-11 cursor-pointer items-center rounded-lg border border-slate-900/15 bg-white px-4 py-2 text-xs font-medium text-[#0F172A] transition-colors duration-150 ease-out hover:bg-[#F1F3F6]"
                  >
                    {copied ? "JSON Tersalin" : "Salin JSON"}
                  </button>
                  <button
                    type="button"
                    onClick={handleReset}
                    className="inline-flex min-h-11 cursor-pointer items-center rounded-lg border border-slate-900/10 bg-transparent px-4 py-2 text-xs font-medium text-[#475569] transition-colors duration-150 ease-out hover:border-slate-900/20 hover:bg-[#F1F3F6] hover:text-[#0F172A]"
                  >
                    Analisis Foto Lain
                  </button>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-slate-900/10 bg-[#F7F8FA] p-4 text-xs leading-relaxed text-[#475569]">
                {file
                  ? "Foto siap diuji. Klik tombol Analisis Foto untuk mendapatkan pembacaan kalori dan makronutrisi."
                  : "Belum ada foto dipilih. Unggah satu foto makanan di panel kiri untuk memulai."}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}