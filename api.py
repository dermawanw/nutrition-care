from functools import lru_cache
from io import BytesIO
from pathlib import Path

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
import numpy as np
import onnxruntime as ort
from PIL import Image, UnidentifiedImageError

TARGETS = ("calories", "protein", "fat", "carb")
MEAN = np.array((0.485, 0.456, 0.406), dtype=np.float32)
STD = np.array((0.229, 0.224, 0.225), dtype=np.float32)
MODEL_PATH = Path(__file__).resolve().parent / "models" / "efficientnet_b0.onnx"

app = FastAPI(title="Nutrition Care API", version="1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)


@lru_cache(maxsize=1)
def _session() -> ort.InferenceSession:
    if not MODEL_PATH.exists():
        raise FileNotFoundError(f"Model ONNX tidak ditemukan di {MODEL_PATH}")
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 1
    opts.inter_op_num_threads = 1
    return ort.InferenceSession(
        str(MODEL_PATH),
        sess_options=opts,
        providers=["CPUExecutionProvider"],
    )


def _preprocess(img: Image.Image) -> np.ndarray:
    resized = img.convert("RGB").resize((224, 224), Image.Resampling.BILINEAR)
    arr = np.asarray(resized, dtype=np.float32) / 255.0
    arr = (arr - MEAN) / STD
    return np.transpose(arr, (2, 0, 1))[np.newaxis, ...]


@app.get("/")
def root() -> dict[str, str]:
    return {"message": "Nutrition Care API aktif. Buka /docs untuk dokumentasi."}


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/predict")
async def predict_nutrition(file: UploadFile = File(...)) -> dict[str, float]:
    content = await file.read()
    try:
        img = Image.open(BytesIO(content))
    except UnidentifiedImageError as exc:
        raise HTTPException(
            status_code=400,
            detail="File harus berupa gambar valid (JPG/PNG/WebP).",
        ) from exc

    raw = _session().run(["nutrition"], {"image": _preprocess(img)})[0][0]
    return {name: round(float(val), 2) for name, val in zip(TARGETS, raw)}