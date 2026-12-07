import json
from pathlib import Path
import time

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import pandas as pd
import torch
from torch import nn
from torch.utils.data import DataLoader

from src.dataset import TARGETS, NutritionDataset, get_transforms
from src.model import build_model


@torch.no_grad()
def benchmark_latency_ms(model: nn.Module, device: torch.device, runs: int = 30) -> float:
    model = model.to(device).eval()
    dummy = torch.randn(1, 3, 224, 224, device=device)
    for _ in range(5):
        model(dummy)
    if device.type == "cuda":
        torch.cuda.synchronize()
    t0 = time.perf_counter()
    for _ in range(runs):
        model(dummy)
    if device.type == "cuda":
        torch.cuda.synchronize()
    return round((time.perf_counter() - t0) / runs * 1000.0, 2)


@torch.no_grad()
def evaluate_checkpoint(
    ckpt_path: Path, test_df: pd.DataFrame, device: torch.device
) -> tuple[dict, pd.DataFrame]:
    ckpt = torch.load(ckpt_path, map_location=device, weights_only=True)
    run_name = ckpt.get("run_name", ckpt_path.stem.removesuffix("_best"))
    arch = ckpt["arch"]
    mean, std = ckpt["mean"], ckpt["std"]

    model = build_model(arch, num_outputs=len(TARGETS), pretrained=False).to(device)
    model.load_state_dict(ckpt["state_dict"])
    model.eval()

    ds = NutritionDataset(test_df, mean, std, get_transforms(is_train=False))
    loader = DataLoader(ds, batch_size=32, shuffle=False, num_workers=0)

    preds_all = [model(x.to(device)).cpu() for x, _ in loader]
    preds = (torch.cat(preds_all) * torch.tensor(std) + torch.tensor(mean)).clamp(min=0.0)
    trues = torch.tensor(test_df[TARGETS].to_numpy(dtype="float32"))

    metrics = {}
    out_df = test_df[["dish_id", "image_path"]].copy()
    for i, name in enumerate(TARGETS):
        diff = preds[:, i] - trues[:, i]
        ss_res = diff.pow(2).sum().item()
        ss_tot = (trues[:, i] - trues[:, i].mean()).pow(2).sum().item()
        r2 = 1.0 - (ss_res / ss_tot) if ss_tot > 0 else 0.0
        metrics[name] = {
            "mae": round(diff.abs().mean().item(), 2),
            "rmse": round(diff.pow(2).mean().sqrt().item(), 2),
            "r2": round(r2, 4),
        }
        out_df[f"true_{name}"] = trues[:, i].numpy().round(2)
        out_df[f"pred_{name}"] = preds[:, i].numpy().round(2)

    out_df["abs_err_calories"] = (out_df["pred_calories"] - out_df["true_calories"]).abs().round(2)
    out_df.sort_values("abs_err_calories", ascending=False).to_csv(
        Path(f"reports/test_predictions_{run_name}.csv"), index=False
    )

    gpu_ms = benchmark_latency_ms(model, torch.device("cuda")) if torch.cuda.is_available() else None
    cpu_ms = benchmark_latency_ms(model, torch.device("cpu"))

    result = {
        "run_name": run_name,
        "arch": arch,
        "config": ckpt.get("config", {}),
        "num_params": ckpt.get("num_params", sum(p.numel() for p in model.parameters())),
        "model_size_mb": round(ckpt_path.stat().st_size / (1024 * 1024), 2),
        "train_time_sec": ckpt.get("train_time_sec"),
        "latency_cpu_ms": cpu_ms,
        "latency_gpu_ms": gpu_ms,
        "test_metrics": metrics,
    }
    return result, out_df


def save_plots(results: list[dict], best_name: str, best_df: pd.DataFrame) -> None:
    fig_dir = Path("reports/figures")
    fig_dir.mkdir(parents=True, exist_ok=True)

    # 1. Kurva Training vs Validation (Loss & Calories MAE)
    histories = []
    for r in results:
        h_path = Path(f"reports/{r['run_name']}_val_metrics.json")
        if h_path.exists():
            data = json.loads(h_path.read_text())
            if data.get("history") and "train_cal_mae" in data["history"][0]:
                histories.append((r["run_name"], data["history"]))

    if histories:
        fig, axes = plt.subplots(1, 2, figsize=(12, 4.5))
        for name, hist in histories:
            ep = [h["epoch"] for h in hist]
            line = axes[0].plot(ep, [h["val_loss"] for h in hist], label=f"{name} (val)")[0]
            axes[0].plot(
                ep, [h["train_loss"] for h in hist], "--", color=line.get_color(), alpha=0.5
            )
            axes[1].plot(
                ep, [h["val_cal_mae"] for h in hist], color=line.get_color(), label=f"{name} (val)"
            )
            axes[1].plot(
                ep, [h["train_cal_mae"] for h in hist], "--", color=line.get_color(), alpha=0.5
            )

        axes[0].set(title="Loss per Epoch (solid=val, dashed=train)", xlabel="Epoch", ylabel="SmoothL1 Loss")
        axes[1].set(title="Calories MAE per Epoch (solid=val, dashed=train)", xlabel="Epoch", ylabel="MAE (kcal)")
        for ax in axes:
            ax.grid(alpha=0.3)
            ax.legend(fontsize=8)
        fig.tight_layout()
        fig.savefig(fig_dir / "learning_curves.png", dpi=150)
        plt.close(fig)

    # 2. Perbandingan Model di Test Set
    names = [r["run_name"] for r in results]
    cal_maes = [r["test_metrics"]["calories"]["mae"] for r in results]
    cal_r2s = [r["test_metrics"]["calories"]["r2"] for r in results]

    fig, axes = plt.subplots(1, 2, figsize=(11, 4))
    axes[0].bar(names, cal_maes, color="#2563eb")
    axes[0].set(title="Test Calories MAE (Lebih Rendah Lebih Baik)", ylabel="MAE (kcal)")
    axes[1].bar(names, cal_r2s, color="#16a34a")
    axes[1].set(title="Test Calories R² (Lebih Tinggi Lebih Baik)", ylabel="R²")
    for ax in axes:
        ax.tick_params(axis="x", rotation=15)
        ax.grid(axis="y", alpha=0.3)
    fig.tight_layout()
    fig.savefig(fig_dir / "model_comparison.png", dpi=150)
    plt.close(fig)

    # 3. Scatter Prediksi vs Aktual untuk Model Terbaik
    fig, axes = plt.subplots(2, 2, figsize=(9, 8))
    units = {"calories": "kcal", "protein": "g", "fat": "g", "carb": "g"}
    for ax, target in zip(axes.flat, TARGETS):
        y_t = best_df[f"true_{target}"]
        y_p = best_df[f"pred_{target}"]
        lim = max(y_t.max(), y_p.max()) * 1.05
        ax.scatter(y_t, y_p, alpha=0.45, s=18)
        ax.plot([0, lim], [0, lim], "r--", linewidth=1)
        ax.set(
            title=f"{target.capitalize()} ({units[target]})",
            xlabel="Actual",
            ylabel="Predicted",
            xlim=(0, lim),
            ylim=(0, lim),
        )
        ax.grid(alpha=0.3)
    fig.suptitle(f"Predicted vs Actual — {best_name} (Test Set, n={len(best_df)})")
    fig.tight_layout()
    fig.savefig(fig_dir / "pred_vs_actual_best.png", dpi=150)
    plt.close(fig)


def main() -> None:
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    test_df = pd.read_csv("data/test.csv")
    ckpts = sorted(Path("models").glob("*_best.pt"))
    if not ckpts:
        raise FileNotFoundError("Belum ada checkpoint *_best.pt di folder models/")

    results = []
    dfs: dict[str, pd.DataFrame] = {}
    for p in ckpts:
        res, out_df = evaluate_checkpoint(p, test_df, device)
        results.append(res)
        dfs[res["run_name"]] = out_df

    Path("reports/test_comparison.json").write_text(json.dumps(results, indent=2))

    rows = []
    for r in results:
        m = r["test_metrics"]
        rows.append(
            {
                "run_name": r["run_name"],
                "arch": r["arch"],
                "params_M": round(r["num_params"] / 1e6, 2),
                "size_MB": r["model_size_mb"],
                "train_s": r["train_time_sec"],
                "cpu_ms": r["latency_cpu_ms"],
                "gpu_ms": r["latency_gpu_ms"],
                "cal_MAE": m["calories"]["mae"],
                "cal_RMSE": m["calories"]["rmse"],
                "cal_R2": m["calories"]["r2"],
                "pro_MAE": m["protein"]["mae"],
                "fat_MAE": m["fat"]["mae"],
                "carb_MAE": m["carb"]["mae"],
            }
        )
    comp_df = pd.DataFrame(rows).sort_values("cal_MAE")
    comp_df.to_csv("reports/model_comparison.csv", index=False)

    best_name = comp_df.iloc[0]["run_name"]
    save_plots(results, best_name, dfs[best_name])

    print(f"\nPerbandingan Final pada {len(test_df)} Gambar Test Set:\n")
    print(comp_df.to_string(index=False))
    print("\nGrafik tersimpan di reports/figures/")


if __name__ == "__main__":
    main()