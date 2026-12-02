from concurrent.futures import ThreadPoolExecutor, as_completed
import csv
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import urlopen

import pandas as pd
from sklearn.model_selection import train_test_split

BASE_URL = "https://storage.googleapis.com/nutrition5k_dataset/nutrition5k_dataset"
DATA_DIR = Path("data")
RAW_DIR = DATA_DIR / "raw"
IMG_DIR = RAW_DIR / "images"

META_FILES = [
    "metadata/dish_metadata_cafe1.csv",
    "metadata/dish_metadata_cafe2.csv",
]
SPLIT_FILES = [
    "dish_ids/splits/depth_train_ids.txt",
    "dish_ids/splits/depth_test_ids.txt",
]


def download_file(url: str, dest: Path) -> bool:
    if dest.exists() and dest.stat().st_size > 0:
        return True
    dest.parent.mkdir(parents=True, exist_ok=True)
    try:
        with urlopen(url, timeout=30) as resp:
            dest.write_bytes(resp.read())
        return True
    except (HTTPError, URLError, TimeoutError):
        return False


def parse_metadata(csv_paths: list[Path]) -> pd.DataFrame:
    rows = []
    for path in csv_paths:
        with path.open("r", encoding="utf-8") as f:
            for row in csv.reader(f):
                if len(row) < 6 or not row[0].startswith("dish_"):
                    continue
                rows.append(
                    {
                        "dish_id": row[0].strip(),
                        "calories": float(row[1]),
                        "mass": float(row[2]),
                        "fat": float(row[3]),
                        "carb": float(row[4]),
                        "protein": float(row[5]),
                    }
                )
    df = pd.DataFrame(rows).drop_duplicates(subset="dish_id")
    return df[(df["calories"] > 0) & (df["mass"] > 0)].reset_index(drop=True)


def load_ids(path: Path) -> list[str]:
    return [line.strip() for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def main() -> None:
    # 1. Download metadata & official split files
    print("Mengunduh metadata dan split resmi...")
    for rel in META_FILES + SPLIT_FILES:
        ok = download_file(f"{BASE_URL}/{rel}", RAW_DIR / rel)
        if not ok:
            raise RuntimeError(f"Gagal mengunduh {rel}")

    df = parse_metadata([RAW_DIR / p for p in META_FILES])
    train_ids = set(load_ids(RAW_DIR / SPLIT_FILES[0]))
    test_ids = set(load_ids(RAW_DIR / SPLIT_FILES[1]))
    target_ids = sorted((train_ids | test_ids) & set(df["dish_id"]))

    # 2. Download gambar overhead RGB secara paralel
    print(f"Mengunduh {len(target_ids)} gambar overhead RGB (paralel)...")
    ok_ids = set()
    with ThreadPoolExecutor(max_workers=16) as pool:
        futures = {
            pool.submit(
                download_file,
                f"{BASE_URL}/imagery/realsense_overhead/{dish_id}/rgb.png",
                IMG_DIR / f"{dish_id}.png",
            ): dish_id
            for dish_id in target_ids
        }
        for i, fut in enumerate(as_completed(futures), 1):
            dish_id = futures[fut]
            if fut.result():
                ok_ids.add(dish_id)
            if i % 500 == 0 or i == len(target_ids):
                print(f"  Progress: {i}/{len(target_ids)} (sukses: {len(ok_ids)})")

    # 3. Gabungkan metadata + path gambar & buat split train / val / test
    df = df[df["dish_id"].isin(ok_ids)].copy()
    df["image_path"] = df["dish_id"].apply(lambda d: f"data/raw/images/{d}.png")
    cols = ["dish_id", "image_path", "calories", "mass", "fat", "carb", "protein"]
    df = df[cols]

    train_full = df[df["dish_id"].isin(train_ids)].reset_index(drop=True)
    test_df = df[df["dish_id"].isin(test_ids)].reset_index(drop=True)
    train_df, val_df = train_test_split(train_full, test_size=0.15, random_state=42)

    train_df.to_csv(DATA_DIR / "train.csv", index=False)
    val_df.to_csv(DATA_DIR / "val.csv", index=False)
    test_df.to_csv(DATA_DIR / "test.csv", index=False)

    print("\nSelesai! Ringkasan dataset:")
    for name, split in [("train", train_df), ("val", val_df), ("test", test_df)]:
        print(
            f"  {name:5s}: {len(split):4d} baris | "
            f"kalori min={split['calories'].min():.1f}, "
            f"median={split['calories'].median():.1f}, "
            f"max={split['calories'].max():.1f}"
        )


if __name__ == "__main__":
    main()