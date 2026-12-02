from pathlib import Path

import pandas as pd
from PIL import Image
import torch
from torch.utils.data import Dataset
from torchvision import transforms

TARGETS = ["calories", "protein", "fat", "carb"]
IMAGENET_MEAN = (0.485, 0.456, 0.406)
IMAGENET_STD = (0.229, 0.224, 0.225)


def get_transforms(is_train: bool) -> transforms.Compose:
    ops: list = [transforms.Resize((224, 224))]
    if is_train:
        ops += [
            transforms.RandomHorizontalFlip(),
            transforms.RandomVerticalFlip(),
        ]
    ops += [
        transforms.ToTensor(),
        transforms.Normalize(IMAGENET_MEAN, IMAGENET_STD),
    ]
    return transforms.Compose(ops)


def compute_target_stats(df: pd.DataFrame) -> tuple[list[float], list[float]]:
    mean = df[TARGETS].mean().astype(float).tolist()
    std = df[TARGETS].std().astype(float).tolist()
    return mean, std


class NutritionDataset(Dataset):
    def __init__(
        self,
        df: pd.DataFrame,
        mean: list[float],
        std: list[float],
        transform: transforms.Compose,
    ) -> None:
        self.paths = [Path(p) for p in df["image_path"]]
        raw_y = torch.tensor(df[TARGETS].to_numpy(dtype="float32"))
        self.targets = (raw_y - torch.tensor(mean)) / torch.tensor(std)
        self.transform = transform

    def __len__(self) -> int:
        return len(self.paths)

    def __getitem__(self, idx: int) -> tuple[torch.Tensor, torch.Tensor]:
        with Image.open(self.paths[idx]) as img:
            x = self.transform(img.convert("RGB"))
        return x, self.targets[idx]