from PIL import Image


def predict(image: Image.Image) -> dict[str, float]:
    """Output dummy sampai model selesai dilatih."""
    return {
        "calories": 420.5,
        "protein": 28.0,
        "fat": 14.2,
        "carb": 45.8,
    }