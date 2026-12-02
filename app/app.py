import sys
from pathlib import Path

import streamlit as st
from PIL import Image

sys.path.append(str(Path(__file__).resolve().parent.parent))
from src.inference import predict

st.title("Nutrition Care")

uploaded = st.file_uploader("Upload foto makanan", type=["jpg", "jpeg", "png"])
if uploaded:
    img = Image.open(uploaded).convert("RGB")
    st.image(img)
    st.json(predict(img))