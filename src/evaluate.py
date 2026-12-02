import json
from pathlib import Path

import pandas as pd
import torch
from torch.utils.data import DataLoader

from src.dataset import TARGETS, NutritionDataset, get_transforms
from src.model import build_model


@torch.no_grad()
def evaluate_checkpoint(ckpt_path: Path, test_df: pd.DataFrame, device: torch.device) -> dict:
    ckpt = torch.load(ckpt_path, map_location=device, weights_only=True)
    arch = ckpt["arch"]
    mean, std = ckpt["mean"], ckpt["std"]

    model = build_model(arch, num_outputs=len(TARGETS), pretrained=False).to(device)
    model.load_state_dict(ckpt["state_dict"])
    model.eval()

    ds = NutritionDataset(test_df, mean, std, get_transforms(is_train=False))
    loader = DataLoader(ds, batch_size=32, shuffle=False, num_workers=0)

    preds_all = []
    for x, _ in loader:
        preds_all.append(model(x.to(device)).cpu())

    preds = (torch.cat(preds_all) * torch.tensor(std) + torch.tensor(mean)).clamp(min=0.0)
    trues = torch.tensor(test_df[TARGETS].to_numpy(dtype="float32"))

    metrics = {}
    out_df = test_df[["dish_id", "image_path"]].copy()
    for i, name in enumerate(TARGETS):
        diff = preds[:, i] - trues[:, i]
        metrics[name] = {
            "mae": round(diff.abs().mean().item(), 2),
            "rmse": round(diff.pow(2).mean().sqrt().item(), 2),
        }
        out_df[f"true_{name}"] = trues[:, i].numpy().round(2)
        out_df[f"pred_{name}"] = preds[:, i].numpy().round(2)

    out_df["abs_err_calories"] = (out_df["pred_calories"] - out_df["true_calories"]).abs().round(2)
    out_df.sort_values("abs_err_calories", ascending=False).to_csv(
        Path(f"reports/test_predictions_{arch}.csv"), index=False
    )
    return {"arch": arch, "test_metrics": metrics}


def main() -> None:
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    test_df = pd.read_csv("data/test.csv")
    ckpts = sorted(Path("models").glob("*_best.pt"))
    if not ckpts:
        raise FileNotFoundError("Belum ada checkpoint *_best.pt di folder models/")

    results = [evaluate_checkpoint(p, test_df, device) for p in ckpts]
    Path("reports/test_comparison.json").write_text(json.dumps(results, indent=2))

    print(f"\nEvaluasi pada {len(test_df)} gambar test set:")
    for r in results:
        print(f"\n=== {r['arch']} ===")
        for name, m in r["test_metrics"].items():
            unit = "kcal" if name == "calories" else "g"
            print(f"  {name:8s}: MAE = {m['mae']:6.2f} {unit} | RMSE = {m['rmse']:6.2f} {unit}")


if __name__ == "__main__":
    main()