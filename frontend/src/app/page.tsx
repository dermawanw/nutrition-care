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
      .slice(0, 3);
  } catch {
    return [];
  }
}

export default function HomePage() {
  const sampleFiles = getAvailableSamples();

  return (
    <div className="min-h-screen px-4 py-4 sm:px-6 sm:py-8">
      <NutritionInstrument
        apiBaseUrl={API_BASE_URL}
        sampleFiles={sampleFiles}
      />
    </div>
  );
}