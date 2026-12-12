# Nutrition Care

Estimasi nutrisi makanan (**kalori, protein, lemak, karbohidrat**) dari satu foto piring menggunakan **EfficientNet-B0** (PyTorch) yang dilatih pada dataset **Nutrition5k** (3.260 gambar *overhead* RGB).

---

## Peta Folder (Baca Dulu)

| Folder | Fungsi | Status |
| :--- | :--- | :--- |
| `app/` | Kode antarmuka aplikasi (Streamlit) | **Area kerja Tim App** |
| `reports/` | Tabel metrik (`.csv`/`.json`) & 3 grafik (`.png`) | **Bahan Tim Laporan** |
| `models/` | Tempat menaruh file bobot `.pt` (tidak masuk Git) | Download dari **Releases** |
| `src/` | Pipeline data, training, evaluasi, dan `inference.py` | Sudah selesai (tidak perlu diubah) |

---

## Panduan Cepat untuk Tim App

Kalian cukup menyentuh folder `app/`. Ikuti 4 langkah ini untuk menjalankan aplikasi di laptop:

### 1. Clone repo & install dependensi
Pastikan sudah menginstal `uv` (atau Python 3.10+).
```bash
git clone https://github.com/dermawanw/nutrition-care.git
cd nutrition-care
uv sync # sesuaikan jika di pyproject.toml memakai flag khusus CPU
