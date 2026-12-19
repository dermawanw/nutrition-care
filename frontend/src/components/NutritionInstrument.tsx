"use client";

import {
  ChangeEvent,
  DragEvent,
  Fragment,
  KeyboardEvent,
  useEffect,
  useRef,
  useState,
} from "react";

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
const DIRECT_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const DONUT_RADIUS = 68;
const DONUT_CIRCUMFERENCE = 2 * Math.PI * DONUT_RADIUS;
const RETRYABLE_STATUSES = new Set([502, 503, 504]);
const MAX_ANALYZE_ATTEMPTS = 4;
const RETRY_DELAY_MS = 3500;

function sleepWithSignal(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function normalizeImageFile(rawFile: File): Promise<File> {
  if (DIRECT_TYPES.has(rawFile.type)) {
    return rawFile;
  }

  const objectUrl = URL.createObjectURL(rawFile);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () =>
        reject(
          new Error(
            "Browser tidak dapat membaca format gambar ini. Jika file .HEIC dari iPhone, ubah ke JPG atau PNG terlebih dahulu."
          )
        );
      el.src = objectUrl;
    });

    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth || img.width;
    canvas.height = img.naturalHeight || img.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Gagal memproses gambar di browser.");
    }
    ctx.drawImage(img, 0, 0);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.92)
    );
    if (!blob) {
      throw new Error("Gagal mengonversi gambar ke format JPEG.");
    }

    const baseName = rawFile.name.replace(/\.[^.]+$/, "") || "dish";
    return new File([blob], `${baseName}.jpg`, { type: "image/jpeg" });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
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
  const dragDepthRef = useRef(0);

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

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/health", { signal: controller.signal }).catch(() => {
      // Abaikan error warmup di latar belakang
    });
    return () => controller.abort();
  }, []);

  function openFilePicker() {
    if (isLoading) return;
    fileInputRef.current?.click();
  }

  async function selectFile(nextFile: File, sampleName: string | null = null) {
    if (nextFile.size > MAX_FILE_BYTES) {
      setError("Ukuran file melebihi batas 10 MB. Pilih foto lebih kecil.");
      return;
    }

    try {
      const normalized = await normalizeImageFile(nextFile);
      if (normalized.size > MAX_FILE_BYTES) {
        setError("Ukuran file setelah konversi melebihi 10 MB.");
        return;
      }

      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setFile(normalized);
      setPreviewUrl(URL.createObjectURL(normalized));
      setActiveSample(sampleName);
      setResult(null);
      setError(null);
      setCopied(false);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Format file tidak didukung. Gunakan JPG, PNG, atau WebP."
      );
    }
  }

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const picked = event.target.files?.[0];
    event.target.value = "";
    if (picked) {
      await selectFile(picked, null);
    }
  }

  function handleDragEnter(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current += 1;
    if (!isLoading) setIsDragging(true);
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragging(false);
    }
  }

  async function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = 0;
    setIsDragging(false);
    if (isLoading) return;

    const dropped = event.dataTransfer.files?.[0];
    if (dropped) {
      await selectFile(dropped, null);
    }
  }

  function handleDropzoneKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      openFilePicker();
    }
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
      await selectFile(sampleFile, filename);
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

    try {
      for (let attempt = 1; attempt <= MAX_ANALYZE_ATTEMPTS; attempt++) {
        const formData = new FormData();
        formData.append("file", file);

        const res = await fetch("/api/predict", {
          method: "POST",
          body: formData,
          signal: controller.signal,
        });

        if (
          RETRYABLE_STATUSES.has(res.status) &&
          attempt < MAX_ANALYZE_ATTEMPTS
        ) {
          await sleepWithSignal(RETRY_DELAY_MS, controller.signal);
          continue;
        }

        if (!res.ok) {
          let detail = `Server mengembalikan status ${res.status}.`;
          try {
            const payload = (await res.json()) as { detail?: string };
            if (payload.detail) detail = payload.detail;
          } catch {
            // Gunakan pesan status default bila respons bukan JSON
          }
          throw new Error(detail);
        }

        const data = (await res.json()) as NutritionResult;
        setResult(data);
        return;
      }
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

  const totalMacroGrams = result
    ? result.protein + result.fat + result.carb
    : null;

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

  const dominantKey = shares
    ? shares.fat >= shares.protein && shares.fat >= shares.carb
      ? "fat"
      : shares.protein >= shares.carb
        ? "protein"
        : "carb"
    : null;

  const donutSegments = ratios
    ? (() => {
        const gap = 4;
        const pLen = Math.max(0, ratios.protein * DONUT_CIRCUMFERENCE - gap);
        const fLen = Math.max(0, ratios.fat * DONUT_CIRCUMFERENCE - gap);
        const cLen = Math.max(0, ratios.carb * DONUT_CIRCUMFERENCE - gap);
        return {
          pLen,
          fLen,
          cLen,
          fOffset: -(ratios.protein * DONUT_CIRCUMFERENCE),
          cOffset: -((ratios.protein + ratios.fat) * DONUT_CIRCUMFERENCE),
        };
      })()
    : null;

  const macroRows = [
    {
      key: "protein" as const,
      label: "Protein",
      grams: result ? `${result.protein.toFixed(2)} g` : "0.00 g",
      pct: shares ? shares.protein : 0,
    },
    {
      key: "fat" as const,
      label: "Lemak Total",
      grams: result ? `${result.fat.toFixed(2)} g` : "0.00 g",
      pct: shares ? shares.fat : 0,
    },
    {
      key: "carb" as const,
      label: "Karbohidrat",
      grams: result ? `${result.carb.toFixed(2)} g` : "0.00 g",
      pct: shares ? shares.carb : 0,
    },
  ];

  return (
    <div className="relative mx-auto flex min-h-screen max-w-[1160px] flex-col overflow-hidden bg-[#F6F8F4] px-4 pt-4 pb-8 sm:min-h-0 sm:rounded-[28px] sm:border sm:border-[#DCE2D8] sm:px-8 sm:pt-7 sm:pb-9">
      {/* Ilustrasi makanan kartun kanan atas menyatu dengan latar */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-[64px] -right-2 z-0 hidden select-none md:block md:w-[340px] lg:w-[440px] xl:w-[480px]"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/hero-salad.png"
          alt=""
          width={480}
          height={360}
          fetchPriority="high"
          className="h-auto w-full object-contain mix-blend-multiply"
        />
      </div>

      {/* Header responsif: 2 baris ringkas di HP, 1 baris di tablet/desktop */}
      <header className="relative z-20 flex flex-wrap items-center justify-between gap-2.5 sm:gap-4">
        <a
          href="#analisis"
          className="order-1 inline-flex h-9 items-center gap-2 text-base font-bold tracking-[-0.02em] text-[#14231B] sm:h-11 sm:gap-3 sm:text-xl"
        >
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#E3E8DF] bg-white text-[#14231B] sm:h-9 sm:w-9">
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
              className="sm:h-5 sm:w-5"
            >
              <path
                d="M3.5 13H20.5C20.5 17.6 16.7 21 12 21C7.3 21 3.5 17.6 3.5 13Z"
                fill="#F6F8F4"
                stroke="#14231B"
                strokeWidth="1.5"
                strokeLinejoin="round"
              />
              <path
                d="M9.5 12.5C9 8.5 11.2 5.2 15.2 4.8C15.5 8.7 13.3 11.6 9.5 12.5Z"
                fill="#A3E635"
                stroke="#14231B"
                strokeWidth="1.5"
                strokeLinejoin="round"
              />
              <path
                d="M12.8 12.5C14 9.3 16.8 7.5 19.5 8C18.8 10.9 16.1 12.5 12.8 12.5Z"
                fill="#84CC16"
                stroke="#14231B"
                strokeWidth="1.5"
                strokeLinejoin="round"
              />
            </svg>
          </span>
          <span>Nutrition Care</span>
        </a>

        <nav
          aria-label="Navigasi utama"
          className="order-3 flex w-full items-center gap-2 border-t border-[#E3E8DF] pt-2.5 sm:order-2 sm:w-auto sm:border-0 sm:pt-0"
        >
          <a
            href="#analisis"
            className="inline-flex h-9 flex-1 items-center justify-center whitespace-nowrap rounded-full bg-[#A3E635] px-3 text-center text-xs font-semibold text-[#14231B] transition-colors duration-150 hover:bg-[#96DA28] sm:h-11 sm:flex-none sm:px-5 sm:text-sm"
          >
            Analisis
          </a>
          <a
            href={`${apiBaseUrl}/docs`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-9 flex-1 items-center justify-center whitespace-nowrap rounded-full border border-[#DCE2D8] bg-white px-3 text-center text-xs font-medium text-[#526058] transition-colors duration-150 hover:bg-white/80 hover:text-[#14231B] sm:h-11 sm:flex-none sm:border-0 sm:bg-transparent sm:px-4 sm:text-sm"
          >
            Dokumentasi API
          </a>
        </nav>

        <button
          type="button"
          onClick={handleCopyJson}
          disabled={!result}
          title={
            result
              ? "Salin hasil prediksi JSON"
              : "Analisis foto terlebih dahulu untuk menyalin JSON"
          }
          className="order-2 inline-flex h-9 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full border border-[#DCE2D8] bg-white px-3 text-xs font-medium text-[#14231B] transition-colors duration-150 hover:border-[#163B29] disabled:cursor-not-allowed disabled:opacity-50 sm:order-3 sm:h-11 sm:gap-2 sm:px-4 sm:text-sm"
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className="shrink-0 sm:h-[18px] sm:w-[18px]"
          >
            <rect x="9" y="9" width="13" height="13" rx="2" />
            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
          </svg>
          <span>{copied ? "Tersalin" : "Salin JSON"}</span>
        </button>
      </header>

      {/* Main Content */}
      <main id="analisis" className="relative z-10 mt-4 sm:mt-8">
        {/* Hero Headline */}
        <div className="mb-4 max-w-[460px] sm:mb-7">
          <h1 className="text-[22px] font-bold leading-[1.22] tracking-[-0.025em] text-[#14231B] sm:text-[34px] sm:leading-[1.18]">
            Estimasi Kalori &amp; Makronutrisi dari Satu Foto Piring
          </h1>
          <p className="mt-1.5 text-xs leading-relaxed text-[#526058] sm:mt-2.5 sm:text-sm">
            Model regresi visual EfficientNet-B0 dilatih pada 3.260 foto RGB
            overhead dari dataset Nutrition5k dan dijalankan melalui ONNX
            Runtime.
          </p>
        </div>

        {/* Baris Bento 1: Area Unggah Foto (7 col) + Kartu Kalori Hijau Limau (5 col) */}
        <section
          aria-label="Area unggah foto dan estimasi kalori total"
          className="grid grid-cols-1 gap-4 sm:gap-5 lg:grid-cols-12 lg:items-stretch"
        >
          {/* Kartu Kiri: Input & Pratinjau Foto */}
          <div className="flex flex-col justify-between rounded-[20px] border border-[#E3E8DF] bg-white p-4 sm:rounded-[24px] sm:p-6 lg:col-span-7">
            <div>
              {/* Baris atas: Segmented Sampel + Nama File */}
              <div className="mb-3.5 flex flex-col gap-2.5 sm:mb-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3">
                {sampleFiles.length > 0 ? (
                  <div
                    role="group"
                    aria-label="Pilihan foto sampel uji"
                    className="grid w-full grid-cols-3 items-center rounded-full bg-[#F3F5F1] p-1 sm:inline-flex sm:w-auto"
                  >
                    {sampleFiles.map((name, idx) => {
                      const isSelected = activeSample === name;
                      return (
                        <Fragment key={name}>
                          {idx > 0 && (
                            <span
                              aria-hidden="true"
                              className="hidden h-3.5 w-px bg-[#DCE2D8] sm:inline-block"
                            />
                          )}
                          <button
                            type="button"
                            disabled={isLoading}
                            onClick={() => handleSelectSample(name)}
                            className={`h-9 cursor-pointer rounded-full px-2 text-xs font-semibold transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50 sm:px-3.5 ${
                              isSelected
                                ? "bg-white text-[#14231B] shadow-2xs"
                                : "text-[#6B7870] hover:text-[#14231B]"
                            }`}
                          >
                            Sampel {idx + 1}
                          </button>
                        </Fragment>
                      );
                    })}
                  </div>
                ) : (
                  <span className="text-sm font-semibold text-[#14231B]">
                    Foto Piring Makanan
                  </span>
                )}

                <span className="inline-flex w-full items-center justify-between gap-2 font-mono text-[11px] font-medium tabular-nums text-[#526058] sm:w-auto sm:max-w-full sm:justify-end sm:text-xs sm:text-[#14231B]">
                  <span className="truncate">
                    {file
                      ? `${file.name} (${formatBytes(file.size)})`
                      : "JPG / PNG / WebP, maks. 10 MB"}
                  </span>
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
                    className="shrink-0 text-[#526058] sm:h-[18px] sm:w-[18px]"
                  >
                    <rect x="3" y="3" width="18" height="18" rx="3" />
                    <circle cx="9" cy="9" r="1.5" />
                    <path d="M21 15l-5-5L5 21" />
                  </svg>
                </span>
              </div>

              <label htmlFor="plate-upload" className="sr-only">
                Pilih foto piring makanan
              </label>
              <input
                ref={fileInputRef}
                id="plate-upload"
                type="file"
                accept="image/*"
                onChange={handleFileChange}
                className="sr-only"
              />

              {/* Stage Upload / Pratinjau */}
              <div className="relative">
                <div
                  role="button"
                  tabIndex={isLoading ? -1 : 0}
                  aria-disabled={isLoading}
                  aria-label={
                    previewUrl
                      ? "Klik atau tarik foto lain untuk mengganti gambar"
                      : "Klik atau tarik foto piring makanan ke area ini"
                  }
                  onClick={openFilePicker}
                  onKeyDown={handleDropzoneKeyDown}
                  onDragEnter={handleDragEnter}
                  onDragOver={handleDragOver}
                  onDragLeave={handleDragLeave}
                  onDrop={handleDrop}
                  className={`relative flex min-h-[184px] w-full flex-col items-center justify-center overflow-hidden rounded-[16px] border transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-[#163B29] sm:min-h-[300px] ${
                    isLoading
                      ? "cursor-not-allowed border-[#E3E8DF] bg-[#F5F6F3]"
                      : isDragging
                        ? "cursor-copy border-dashed border-[#163B29] bg-[#ECF9D2]"
                        : previewUrl
                          ? "cursor-pointer border-[#E8ECE5] bg-[#F5F6F3] hover:border-[#A3B1A8]"
                          : "cursor-pointer border-dashed border-[#CBD4C6] bg-[#F5F6F3] hover:border-[#8B9B91] hover:bg-[#EFF2EC]"
                  }`}
                >
                  {/* 4 Tanda Bidik Sudut 90° */}
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute top-3 left-3 z-10 h-3 w-3 rounded-tl-[2px] border-t-[1.5px] border-l-[1.5px] border-[#526058] sm:top-3.5 sm:left-3.5"
                  />
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute top-3 right-3 z-10 h-3 w-3 rounded-tr-[2px] border-t-[1.5px] border-r-[1.5px] border-[#526058] sm:top-3.5 sm:right-3.5"
                  />
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute bottom-3 left-3 z-10 h-3 w-3 rounded-bl-[2px] border-b-[1.5px] border-l-[1.5px] border-[#526058] sm:bottom-3.5 sm:left-3.5"
                  />
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute bottom-3 right-3 z-10 h-3 w-3 rounded-br-[2px] border-b-[1.5px] border-r-[1.5px] border-[#526058] sm:bottom-3.5 sm:right-3.5"
                  />

                  {!previewUrl ? (
                    <div className="pointer-events-none flex flex-col items-center p-5 text-center sm:p-6">
                      <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl border border-[#E3E8DF] bg-white text-[#14231B] sm:h-12 sm:w-12">
                        <svg
                          width="18"
                          height="18"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                          <polyline points="17 8 12 3 7 8" />
                          <line x1="12" y1="3" x2="12" y2="15" />
                        </svg>
                      </div>
                      <span className="text-sm font-semibold text-[#14231B]">
                        Ketuk untuk memilih atau tarik foto piring ke sini
                      </span>
                      <span className="mt-1 max-w-sm text-xs text-[#526058]">
                        Gunakan sudut foto tegak lurus 90° di atas piring agar
                        proporsi lauk terbaca akurat
                      </span>
                    </div>
                  ) : (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={previewUrl}
                      alt={
                        file
                          ? `Pratinjau foto ${file.name}`
                          : "Pratinjau makanan"
                      }
                      width={640}
                      height={480}
                      fetchPriority="high"
                      className="pointer-events-none max-h-[260px] w-full object-contain p-3 sm:max-h-[320px] sm:p-4"
                    />
                  )}
                </div>

                {/* Tombol Bulat Hijau Limau Menumpang di Sudut Kanan Bawah Kotak Gambar */}
                <button
                  type="button"
                  disabled={isLoading}
                  onClick={openFilePicker}
                  aria-label="Unggah foto makanan dari perangkat"
                  title="Unggah foto dari perangkat"
                  className="absolute right-4 -bottom-7 z-20 hidden h-14 w-14 cursor-pointer items-center justify-center rounded-full bg-[#A3E635] text-[#14231B] ring-4 ring-white transition-colors duration-150 hover:bg-[#96DA28] active:bg-[#88CC1E] disabled:cursor-not-allowed disabled:opacity-50 sm:inline-flex"
                >
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M7 17L17 7" />
                    <path d="M8 7h9v9" />
                  </svg>
                </button>
              </div>

              {/* Banner Error di Dalam Kartu Upload */}
              {error && (
                <div
                  role="alert"
                  className="mt-4 sm:mt-9 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#F3C6C6] bg-[#FEF2F2] px-4 py-3 text-xs text-[#8F1D1D] sm:mt-9"
                >
                  <div>
                    <p className="font-semibold">Analisis gagal</p>
                    <p className="mt-0.5 leading-relaxed">{error}</p>
                  </div>
                  {file && (
                    <button
                      type="button"
                      onClick={handleAnalyze}
                      className="inline-flex h-9 cursor-pointer items-center rounded-full border border-[#B91C1C] bg-white px-4 text-xs font-semibold text-[#8F1D1D] transition-colors duration-150 hover:bg-[#FEE2E2]"
                    >
                      Coba Lagi
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Baris Tombol Aksi: full-width rapi di HP, sebaris di desktop */}
            <div className="mt-4 sm:mt-5 flex flex-col gap-2 sm:mt-5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-2.5 sm:pr-20">
              {!previewUrl ? (
                <button
                  type="button"
                  onClick={openFilePicker}
                  className="inline-flex h-11 w-full cursor-pointer items-center justify-center rounded-full bg-[#163B29] px-6 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#0F2A1D] active:bg-[#0A1E14] sm:w-auto"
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
                    className="inline-flex h-11 w-full cursor-pointer items-center justify-center rounded-full bg-[#163B29] px-6 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#0F2A1D] active:bg-[#0A1E14] disabled:cursor-not-allowed disabled:bg-[#5E7468] sm:w-auto"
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
                      className="inline-flex h-11 w-full cursor-pointer items-center justify-center rounded-full border border-[#DCE2D8] bg-white px-5 text-sm font-medium text-[#14231B] transition-colors duration-150 hover:bg-[#F3F5F1] sm:w-auto"
                    >
                      Batalkan
                    </button>
                  ) : (
                    <div className="flex items-center gap-2 sm:contents">
                      <button
                        type="button"
                        onClick={openFilePicker}
                        className="inline-flex h-11 flex-1 cursor-pointer items-center justify-center rounded-full border border-[#DCE2D8] bg-white px-5 text-sm font-medium text-[#14231B] transition-colors duration-150 hover:border-[#163B29] sm:flex-none"
                      >
                        Ganti Foto
                      </button>
                      <button
                        type="button"
                        onClick={handleReset}
                        className="inline-flex h-11 cursor-pointer items-center justify-center rounded-full px-4 text-sm font-medium text-[#6B7870] transition-colors duration-150 hover:text-[#14231B] sm:px-3"
                      >
                        Hapus
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Kartu Kanan: Estimasi Energi Total (Hijau Limau) */}
          <div
            aria-live="polite"
            className="flex flex-col justify-between rounded-[20px] bg-[#A3E635] p-5 text-[#14231B] sm:rounded-[24px] sm:p-7 lg:col-span-5"
          >
            <div>
              <span className="inline-flex items-center rounded-full bg-[#163B29] px-3.5 py-1.5 font-mono text-[11px] font-semibold tracking-wide text-[#D9F99D] sm:px-4 sm:text-xs">
                EFFICIENTNET-B0
              </span>

              <div className="mt-5 sm:mt-7">
                <p className="text-sm font-medium text-[#14231B]/80">
                  Estimasi Energi Total
                </p>
                <div className="mt-1.5 flex flex-wrap items-center gap-2.5 sm:mt-2 sm:gap-3">
                  <span className="font-mono text-[32px] font-bold leading-tight tracking-tight tabular-nums text-[#14231B] sm:text-[42px]">
                    {result ? `${result.calories.toFixed(1)} kcal` : "0.0 kcal"}
                  </span>
                  <span className="inline-flex rounded-full bg-white px-3 py-1 text-xs font-semibold text-[#14231B]">
                    Per 1 Porsi
                  </span>
                </div>
              </div>

              {isLoading && (
                <div className="mt-4 rounded-2xl bg-[#163B29] p-4 text-xs leading-relaxed text-[#ECF9D2] sm:mt-5">
                  <p className="font-mono font-semibold tabular-nums">
                    Inferensi berjalan ({elapsedSec} dtk)
                  </p>
                  <p className="mt-1 text-[#D9F99D]">
                    {elapsedSec >= 5
                      ? "Server Render sedang bangun (cold start), biasanya memerlukan sekitar 50 detik pada permintaan pertama."
                      : "Mengirim foto ke endpoint /predict pada server ONNX."}
                  </p>
                </div>
              )}
            </div>

            <div className="mt-5 grid grid-cols-2 gap-2.5 sm:mt-8 sm:gap-3">
              <div className="rounded-[14px] bg-[#BCEE68] p-3 sm:rounded-[16px] sm:p-4">
                <span className="block text-xs font-medium text-[#14231B]/75">
                  Runtime
                </span>
                <span className="mt-1 block whitespace-nowrap text-[13px] font-bold text-[#14231B] sm:text-base">
                  {isLoading ? "Memproses" : "ONNX Aktif"}
                </span>
              </div>
              <div className="rounded-[14px] bg-[#BCEE68] p-3 sm:rounded-[16px] sm:p-4">
                <span className="block text-xs font-medium text-[#14231B]/75">
                  Sudut Foto
                </span>
                <span className="mt-1 block whitespace-nowrap text-[13px] font-bold text-[#14231B] sm:text-base">
                  Overhead 90°
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* Baris Bento 2: 3 Kartu Sejajar */}
        <section
          aria-label="Rincian makronutrisi dan panduan foto"
          className="mt-4 grid grid-cols-1 gap-4 sm:mt-5 sm:gap-5 md:grid-cols-3"
        >
          {/* Kartu Bawah 1: Proporsi Energi */}
          <div className="flex flex-col justify-between rounded-[20px] border border-[#E3E8DF] bg-white p-5 sm:rounded-[24px] sm:p-6">
            <div className="flex min-h-8 items-center justify-between gap-2">
              <h2 className="text-base font-bold tracking-tight text-[#14231B]">
                Proporsi Energi
              </h2>
              <span className="rounded-full bg-[#ECF9D2] px-3 py-1 font-mono text-xs font-semibold text-[#2D5A1E]">
                4/9/4 kcal
              </span>
            </div>

            <div className="my-4 flex items-center justify-center">
              <div className="relative flex h-[164px] w-[164px] items-center justify-center sm:h-[172px] sm:w-[172px]">
                <svg
                  viewBox="0 0 172 172"
                  className="h-full w-full -rotate-90"
                  aria-hidden="true"
                >
                  <circle
                    cx="86"
                    cy="86"
                    r={DONUT_RADIUS}
                    fill="none"
                    stroke="#ECEFE9"
                    strokeWidth="14"
                  />
                  {donutSegments && (
                    <>
                      <circle
                        cx="86"
                        cy="86"
                        r={DONUT_RADIUS}
                        fill="none"
                        stroke="#A3E635"
                        strokeWidth="14"
                        strokeDasharray={`${donutSegments.pLen} ${DONUT_CIRCUMFERENCE}`}
                        strokeDashoffset={0}
                        className="transition-all duration-200 ease-out"
                      />
                      <circle
                        cx="86"
                        cy="86"
                        r={DONUT_RADIUS}
                        fill="none"
                        stroke="#F5B02E"
                        strokeWidth="14"
                        strokeDasharray={`${donutSegments.fLen} ${DONUT_CIRCUMFERENCE}`}
                        strokeDashoffset={donutSegments.fOffset}
                        className="transition-all duration-200 ease-out"
                      />
                      <circle
                        cx="86"
                        cy="86"
                        r={DONUT_RADIUS}
                        fill="none"
                        stroke="#163B29"
                        strokeWidth="14"
                        strokeDasharray={`${donutSegments.cLen} ${DONUT_CIRCUMFERENCE}`}
                        strokeDashoffset={donutSegments.cOffset}
                        className="transition-all duration-200 ease-out"
                      />
                    </>
                  )}
                </svg>

                <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                  <span className="text-[20px] font-bold tracking-tight tabular-nums text-[#14231B] sm:text-[22px]">
                    {result ? `${Math.round(result.calories)} kcal` : "0 kcal"}
                  </span>
                  <span className="mt-0.5 text-xs text-[#6B7870]">
                    Per 1 Porsi
                  </span>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 pt-2 text-center">
              <div>
                <span className="inline-flex items-center gap-1.5 text-xs text-[#526058]">
                  <span
                    className="h-2.5 w-2.5 rounded-full bg-[#A3E635]"
                    aria-hidden="true"
                  />
                  Protein
                </span>
                <span className="mt-1 block text-sm font-bold tabular-nums text-[#14231B]">
                  {shares ? `${shares.protein}%` : "0%"}
                </span>
              </div>
              <div>
                <span className="inline-flex items-center gap-1.5 text-xs text-[#526058]">
                  <span
                    className="h-2.5 w-2.5 rounded-full bg-[#F5B02E]"
                    aria-hidden="true"
                  />
                  Lemak
                </span>
                <span className="mt-1 block text-sm font-bold tabular-nums text-[#14231B]">
                  {shares ? `${shares.fat}%` : "0%"}
                </span>
              </div>
              <div>
                <span className="inline-flex items-center gap-1.5 text-xs text-[#526058]">
                  <span
                    className="h-2.5 w-2.5 rounded-full bg-[#163B29]"
                    aria-hidden="true"
                  />
                  Karbo
                </span>
                <span className="mt-1 block text-sm font-bold tabular-nums text-[#14231B]">
                  {shares ? `${shares.carb}%` : "0%"}
                </span>
              </div>
            </div>
          </div>

          {/* Kartu Bawah 2: Makronutrisi */}
          <div className="flex flex-col justify-between rounded-[20px] border border-[#E3E8DF] bg-white p-5 sm:rounded-[24px] sm:p-6">
            <div className="flex min-h-8 items-center justify-between gap-2">
              <h2 className="text-base font-bold tracking-tight text-[#14231B]">
                Makronutrisi
              </h2>
              <span className="text-xl font-bold leading-none tracking-tight tabular-nums text-[#14231B] sm:text-2xl">
                {totalMacroGrams !== null
                  ? `${totalMacroGrams.toFixed(1)} g`
                  : "0.0 g"}
              </span>
            </div>

            <div className="mt-5 flex flex-1 flex-col justify-center divide-y divide-[#EEF1EC]">
              {macroRows.map((macro) => {
                const isDominant = dominantKey === macro.key && result !== null;
                return (
                  <div key={macro.key} className="py-4 first:pt-0 last:pb-0">
                    <div className="mb-2.5 flex items-baseline justify-between gap-2">
                      <span className="text-sm font-medium text-[#526058]">
                        {macro.label}
                      </span>
                      <span className="text-sm font-bold tabular-nums text-[#14231B]">
                        {macro.grams}
                      </span>
                    </div>

                    <div className="relative h-3 w-full rounded-full bg-[#ECEFE9]">
                      <div
                        style={{ width: `${macro.pct}%` }}
                        className="h-full rounded-full bg-[#A3E635] transition-all duration-200 ease-out"
                      />
                      {isDominant && (
                        <span
                          style={{
                            left: `clamp(24px, ${macro.pct}%, calc(100% - 24px))`,
                          }}
                          className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#163B29] px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-white"
                        >
                          {macro.pct}%
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Kartu Bawah 3: Panduan Foto */}
          <div className="flex flex-col rounded-[20px] border border-[#E3E8DF] bg-white p-5 sm:rounded-[24px] sm:p-6">
            <div className="flex min-h-8 items-center">
              <h2 className="text-base font-bold tracking-tight text-[#14231B]">
                Panduan Foto
              </h2>
            </div>

            <ul className="mt-4 flex flex-1 flex-col justify-between divide-y divide-[#EEF1EC]">
              <li className="flex items-center gap-3 py-3 first:pt-0">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#F3F5F1] text-[#14231B]">
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" />
                    <circle cx="12" cy="13" r="3" />
                  </svg>
                </span>
                <div>
                  <p className="text-sm font-semibold text-[#14231B]">
                    Sudut Atas 90°
                  </p>
                  <p className="text-xs text-[#6B7870]">
                    Foto tegak lurus di atas piring
                  </p>
                </div>
              </li>

              <li className="flex items-center gap-3 py-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#F3F5F1] text-[#14231B]">
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <circle cx="12" cy="12" r="4" />
                    <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
                  </svg>
                </span>
                <div>
                  <p className="text-sm font-semibold text-[#14231B]">
                    Cahaya Merata
                  </p>
                  <p className="text-xs text-[#6B7870]">
                    Hindari bayangan gelap pada lauk
                  </p>
                </div>
              </li>

              <li className="flex items-center gap-3 py-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#F3F5F1] text-[#14231B]">
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M12 3v18" />
                    <path d="M5 7h14" />
                    <path d="M5 7l-2 6h4l-2-6z" />
                    <path d="M19 7l-2 6h4l-2-6z" />
                  </svg>
                </span>
                <div>
                  <p className="text-sm font-semibold text-[#14231B]">
                    Estimasi Visual
                  </p>
                  <p className="text-xs text-[#6B7870]">
                    Bukan pengganti timbangan klinis
                  </p>
                </div>
              </li>

              <li className="flex items-center gap-3 py-3 last:pb-0">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#F3F5F1] text-[#14231B]">
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M12 2.7C12 2.7 6 9.2 6 14a6 6 0 0 0 12 0c0-4.8-6-11.3-6-11.3Z" />
                    <path d="M9.5 14.5a2.5 2.5 0 0 0 2.5 2.5" />
                  </svg>
                </span>
                <div>
                  <p className="text-sm font-semibold text-[#14231B]">
                    Kuah &amp; Minyak
                  </p>
                  <p className="text-xs text-[#6B7870]">
                    Bahan tersembunyi menggeser hasil
                  </p>
                </div>
              </li>
            </ul>
          </div>
        </section>
      </main>
    </div>
  );
}