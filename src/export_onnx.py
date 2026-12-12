from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image
import torch

from src.dataset import IMAGENET_MEAN, IMAGENET_STD, TARGETS, get_transforms
from src.inference import predict as pt_predict
from src.model import build_model

ROOT = Path(__file__).resolve().parent.parent
CKPT_PATH = ROOT / "models" / "efficientnet_b0_best.pt"
ONNX_PATH = ROOT / "models" / "efficientnet_b0.onnx"


class NutritionONNX(torch.nn.Module):
    def __init__(self, model: torch.nn.Module, mean: list[float], std: list[float]) -> None:
        super().__init__()
        self.model = model
        self.register_buffer("mean", torch.tensor(mean, dtype=torch.float32))
        self.register_buffer("std", torch.tensor(std, dtype=torch.float32))

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return torch.clamp(self.model(x) * self.std + self.mean, min=0.0)


def main() -> None:
    ckpt = torch.load(CKPT_PATH, map_location="cpu", weights_only=True)
    assert ckpt["targets"] == TARGETS, f"Urutan target beda: {ckpt['targets']}"

    base = build_model(ckpt["arch"], num_outputs=len(TARGETS), pretrained=False)
    base.load_state_dict(ckpt["state_dict"])
    base.eval()

    wrapped = NutritionONNX(base, ckpt["mean"], ckpt["std"]).eval()
    dummy = torch.randn(1, 3, 224, 224)

    torch.onnx.export(
        wrapped,
        (dummy,),
        ONNX_PATH,
        input_names=["image"],
        output_names=["nutrition"],
        dynamo=True,
        external_data=False,
    )
    print(f"Tersimpan: {ONNX_PATH} ({ONNX_PATH.stat().st_size / 1e6:.2f} MB)")

    # Verifikasi end-to-end (Pillow + NumPy + ONNX vs PyTorch CPU FP32)
    rng = np.random.default_rng(42)
    sample_img = Image.fromarray(rng.integers(0, 256, (300, 400, 3), dtype=np.uint8))

    arr = np.asarray(sample_img.resize((224, 224), Image.Resampling.BILINEAR), dtype=np.float32) / 255.0
    arr = (arr - np.array(IMAGENET_MEAN, dtype=np.float32)) / np.array(IMAGENET_STD, dtype=np.float32)
    x_np = np.transpose(arr, (2, 0, 1))[np.newaxis, ...]

    with torch.no_grad():
        x_pt = get_transforms(is_train=False)(sample_img).unsqueeze(0)
        pt_raw = wrapped(x_pt).squeeze(0).numpy()

    sess = ort.InferenceSession(str(ONNX_PATH), providers=["CPUExecutionProvider"])
    ort_raw = sess.run(["nutrition"], {"image": x_np})[0][0]

    max_diff = float(np.max(np.abs(pt_raw - ort_raw)))
    print("PyTorch CPU:", {k: round(float(v), 2) for k, v in zip(TARGETS, pt_raw)})
    print("ONNX CPU   :", {k: round(float(v), 2) for k, v in zip(TARGETS, ort_raw)})
    print(f"Max diff   : {max_diff:.6f}")
    assert max_diff <= 0.05, "Selisih PyTorch CPU vs ONNX terlalu besar!"
    print("Verifikasi lolos.")


if __name__ == "__main__":
    main()