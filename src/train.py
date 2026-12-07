import argparse
import json
from pathlib import Path
import random
import time

import numpy as np
import pandas as pd
import torch
from torch import nn
from torch.utils.data import DataLoader

from src.dataset import TARGETS, NutritionDataset, compute_target_stats, get_transforms
from src.model import build_model


def set_seed(seed: int = 42) -> None:
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)
    torch.cuda.manual_seed_all(seed)


@torch.no_grad()
def evaluate(
    model: nn.Module,
    loader: DataLoader,
    mean_t: torch.Tensor,
    std_t: torch.Tensor,
    criterion: nn.Module,
    device: torch.device,
) -> tuple[float, dict[str, dict[str, float]]]:
    model.eval()
    total_loss = 0.0
    preds_all, trues_all = [], []

    for x, y in loader:
        x, y = x.to(device, non_blocking=True), y.to(device, non_blocking=True)
        out = model(x)
        total_loss += criterion(out, y).item() * len(x)
        preds_all.append(out.cpu())
        trues_all.append(y.cpu())

    preds = (torch.cat(preds_all) * std_t + mean_t).clamp(min=0.0)
    trues = torch.cat(trues_all) * std_t + mean_t

    metrics: dict[str, dict[str, float]] = {}
    for i, name in enumerate(TARGETS):
        diff = preds[:, i] - trues[:, i]
        metrics[name] = {
            "mae": round(diff.abs().mean().item(), 2),
            "rmse": round(diff.pow(2).mean().sqrt().item(), 2),
        }
    return total_loss / len(loader.dataset), metrics


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--arch", choices=["resnet18", "efficientnet_b0"], default="resnet18")
    parser.add_argument("--run-name", type=str, default=None)
    parser.add_argument("--epochs", type=int, default=20)
    parser.add_argument("--batch-size", type=int, default=32)
    parser.add_argument("--lr", type=float, default=3e-4)
    parser.add_argument("--no-pretrained", action="store_true")
    parser.add_argument("--no-aug", action="store_true")
    parser.add_argument("--overfit-one-batch", action="store_true")
    args = parser.parse_args()

    run_name = args.run_name or args.arch
    use_pretrained = not args.no_pretrained
    use_aug = not args.no_aug

    set_seed(42)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    use_amp = device.type == "cuda"

    train_df = pd.read_csv("data/train.csv")
    val_df = pd.read_csv("data/val.csv")
    mean, std = compute_target_stats(train_df)
    mean_t, std_t = torch.tensor(mean), torch.tensor(std)

    model = build_model(args.arch, num_outputs=len(TARGETS), pretrained=use_pretrained).to(device)
    num_params = sum(p.numel() for p in model.parameters())
    criterion = nn.SmoothL1Loss()
    optimizer = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=1e-4)
    grad_scaler = torch.amp.GradScaler("cuda", enabled=use_amp)

    if args.overfit_one_batch:
        mini_ds = NutritionDataset(train_df.iloc[:16], mean, std, get_transforms(False))
        x_b, y_b = next(iter(DataLoader(mini_ds, batch_size=16, shuffle=False)))
        x_b, y_b = x_b.to(device), y_b.to(device)
        model.train()
        for step in range(1, 81):
            optimizer.zero_grad(set_to_none=True)
            with torch.amp.autocast("cuda", enabled=use_amp):
                loss = criterion(model(x_b), y_b)
            grad_scaler.scale(loss).backward()
            grad_scaler.step(optimizer)
            grad_scaler.update()
            if step in (1, 20, 40, 60, 80):
                print(f"Step {step:2d}/80 | loss={loss.item():.4f}")
        return

    train_loader = DataLoader(
        NutritionDataset(train_df, mean, std, get_transforms(is_train=use_aug)),
        batch_size=args.batch_size,
        shuffle=True,
        num_workers=4,
        pin_memory=use_amp,
        persistent_workers=True,
    )
    val_loader = DataLoader(
        NutritionDataset(val_df, mean, std, get_transforms(is_train=False)),
        batch_size=args.batch_size,
        shuffle=False,
        num_workers=4,
        pin_memory=use_amp,
        persistent_workers=True,
    )
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=args.epochs)

    Path("models").mkdir(exist_ok=True)
    Path("reports").mkdir(exist_ok=True)
    ckpt_path = Path(f"models/{run_name}_best.pt")

    config = {
        "run_name": run_name,
        "arch": args.arch,
        "pretrained": use_pretrained,
        "augmentation": use_aug,
        "lr": args.lr,
        "batch_size": args.batch_size,
        "epochs": args.epochs,
    }

    best_val_loss = float("inf")
    best_metrics: dict = {}
    best_state: dict = {}
    history = []
    t_start = time.perf_counter()

    print(
        f"Training [{run_name}] ({args.arch}, pretrained={use_pretrained}, "
        f"aug={use_aug}, lr={args.lr}) di {device} | params={num_params:,}"
    )

    for epoch in range(1, args.epochs + 1):
        t0 = time.perf_counter()
        model.train()
        train_loss = 0.0
        train_cal_ae = 0.0

        for x, y in train_loader:
            x, y = x.to(device, non_blocking=True), y.to(device, non_blocking=True)
            optimizer.zero_grad(set_to_none=True)
            with torch.amp.autocast("cuda", enabled=use_amp):
                out = model(x)
                loss = criterion(out, y)
            grad_scaler.scale(loss).backward()
            grad_scaler.step(optimizer)
            grad_scaler.update()

            train_loss += loss.item() * len(x)
            cal_pred = (out.detach().float()[:, 0] * std[0] + mean[0]).clamp(min=0.0)
            cal_true = y[:, 0] * std[0] + mean[0]
            train_cal_ae += (cal_pred - cal_true).abs().sum().item()

        train_loss /= len(train_loader.dataset)
        train_cal_mae = train_cal_ae / len(train_loader.dataset)
        val_loss, val_metrics = evaluate(model, val_loader, mean_t, std_t, criterion, device)
        val_cal_mae = val_metrics["calories"]["mae"]
        scheduler.step()

        saved = ""
        if val_loss < best_val_loss:
            best_val_loss = val_loss
            best_metrics = val_metrics
            best_state = {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}
            saved = " *best*"

        history.append(
            {
                "epoch": epoch,
                "train_loss": round(train_loss, 5),
                "val_loss": round(val_loss, 5),
                "train_cal_mae": round(train_cal_mae, 2),
                "val_cal_mae": round(val_cal_mae, 2),
            }
        )
        print(
            f"Epoch {epoch:2d}/{args.epochs} ({time.perf_counter() - t0:.1f}s) | "
            f"loss {train_loss:.4f}/{val_loss:.4f} | "
            f"cal MAE {train_cal_mae:.1f}/{val_cal_mae:.1f}kcal{saved}"
        )

    total_time = round(time.perf_counter() - t_start, 2)
    torch.save(
        {
            "run_name": run_name,
            "arch": args.arch,
            "config": config,
            "num_params": num_params,
            "train_time_sec": total_time,
            "targets": TARGETS,
            "mean": mean,
            "std": std,
            "state_dict": best_state,
        },
        ckpt_path,
    )

    summary = {
        "run_name": run_name,
        "config": config,
        "num_params": num_params,
        "train_time_sec": total_time,
        "best_val_loss": round(best_val_loss, 5),
        "best_val_metrics": best_metrics,
        "history": history,
    }
    Path(f"reports/{run_name}_val_metrics.json").write_text(json.dumps(summary, indent=2))

    print(f"\nSelesai dalam {total_time:.1f}s | Best Val Metrics ({run_name}):")
    for name, m in best_metrics.items():
        unit = "kcal" if name == "calories" else "g"
        print(f"  {name:8s}: MAE = {m['mae']:.2f} {unit} | RMSE = {m['rmse']:.2f} {unit}")


if __name__ == "__main__":
    main()