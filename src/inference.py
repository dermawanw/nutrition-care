from functools import lru_cache
from pathlib import Path

from PIL import Image
import torch

from src.dataset import get_transforms
from src.model import build_model

DEFAULT_CKPT = Path(__file__).resolve().parent.parent / "models" / "efficientnet_b0_best.pt"


@lru_cache(maxsize=1)
def _load_bundle(ckpt_path: Path = DEFAULT_CKPT):
    if not ckpt_path.exists():
        raise FileNotFoundError(
            f"Model tidak ditemukan di {ckpt_path}. "
            "Unduh efficientnet_b0_best.pt lalu taruh di folder models/."
        )
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    ckpt = torch.load(ckpt_path, map_location=device, weights_only=True)
    targets = ckpt["targets"]

    model = build_model(ckpt["arch"], num_outputs=len(targets), pretrained=False).to(device)
    model.load_state_dict(ckpt["state_dict"])
    model.eval()

    mean = torch.tensor(ckpt["mean"], device=device)
    std = torch.tensor(ckpt["std"], device=device)
    return model, targets, mean, std, get_transforms(is_train=False), device


@torch.no_grad()
def predict(image: Image.Image) -> dict[str, float]:
    model, targets, mean, std, transform, device = _load_bundle()
    x = transform(image.convert("RGB")).unsqueeze(0).to(device)
    out = (model(x).squeeze(0) * std + mean).clamp(min=0.0)
    return {name: round(val, 2) for name, val in zip(targets, out.tolist())}