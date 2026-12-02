# Nutrition Care

Estimasi kalori, protein, lemak, dan karbohidrat dari foto makanan (Nutrition5k).

## Setup Lokal (pakai `uv`)
1. Install `uv` jika belum ada:
   - Windows (PowerShell): `powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"`
   - macOS/Linux: `curl -LsSf https://astral.sh/uv/install.sh | sh`
2. Clone & sync environment:
   ```bash
   git clone [https://github.com/dermawanw/nutrition-care.git](https://github.com/dermawanw/nutrition-care.git)
   cd nutrition-care

   # Untuk tim App / Laporan (tanpa GPU NVIDIA):
   uv sync --extra cpu

   # Untuk training dengan GPU NVIDIA (Windows/Linux):
   uv sync --extra cuda