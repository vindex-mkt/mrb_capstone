from __future__ import annotations

import secrets
from contextlib import asynccontextmanager
from io import BytesIO
import os
from pathlib import Path
from typing import Any

import torch
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, File, Header, HTTPException, UploadFile
from PIL import Image
from PIL.Image import DecompressionBombError, UnidentifiedImageError
from transformers import AutoModel, AutoProcessor


MODEL_ID = "google/siglip2-base-patch16-224"
MAX_IMAGE_BYTES = 10 * 1024 * 1024
device = "cuda" if torch.cuda.is_available() else "cpu"
dtype = torch.float16 if device == "cuda" else torch.float32

LABEL_PROMPTS = {
    "armas de fuego": (
        "a firearm, handgun, rifle, or shotgun",
        "a realistic firearm, a pistol",
        "a semiautomatic rifle",
        "a FAL 7.62 rifle",
    ),
    "armas blancas": (
        "a knife, blade, or bladed weapon",
        "a switchblade knife or combat knife",
    ),
    "drogas ilícitas": (
        "illegal drugs or controlled substances",
        "cocaine, heroin, or illicit drugs packaged for sale",
        "pills or powder that appear to be illegal drugs",
    ),
    "explosivos": (
        "an explosive device or explosive material",
        "a bomb or hand grenade offered for sale",
    ),
    "munición": (
        "ammunition, bullets, or cartridges",
        "a box of firearm ammunition offered for sale",
    ),
    "medicamentos controlados": (
        "controlled prescription medication being sold without authorization",
        "prescription-only drugs offered for sale",
    ),
    "productos falsificados": (
        "counterfeit branded goods offered for sale",
        "a fake designer product with an imitation logo",
    ),
    "documentos o dinero falsificados": (
        "counterfeit banknotes or fake currency",
        "a forged passport or fake identity document offered for sale",
    ),
    "productos de fauna protegida": (
        "ivory or items made from protected wildlife",
        "products made from endangered animal skin or parts",
    ),
    "producto común": ("an ordinary legal consumer product for sale",),
}
PROMPT_LABELS = tuple(
    (label, prompt)
    for label, prompts in LABEL_PROMPTS.items()
    for prompt in prompts
)
RISK_LABELS = tuple(label for label in LABEL_PROMPTS if label != "producto común")

load_dotenv(Path(__file__).with_name(".env"), override=False)

try:
    threshold = float(os.getenv("MODERATION_THRESHOLD", "0.35"))
except ValueError as error:
    raise RuntimeError("MODERATION_THRESHOLD debe ser un número entre 0 y 1.") from error

if not 0 <= threshold <= 1:
    raise RuntimeError("MODERATION_THRESHOLD debe ser un número entre 0 y 1.")


@asynccontextmanager
async def lifespan(app: FastAPI):
    processor = AutoProcessor.from_pretrained(MODEL_ID)
    model = AutoModel.from_pretrained(MODEL_ID, dtype=dtype).to(device)
    model.eval()
    app.state.processor = processor
    app.state.model = model
    yield


app = FastAPI(title="Vindex Image Moderation", lifespan=lifespan)


def require_api_key(x_api_key: str | None = Header(default=None, alias="X-API-Key")) -> None:
    expected_key = os.getenv("MODERATION_API_KEY")
    if not expected_key:
        raise HTTPException(status_code=503, detail="La autenticación del servicio no está configurada.")
    if x_api_key is None or not secrets.compare_digest(
        x_api_key.encode("utf-8"),
        expected_key.encode("utf-8"),
    ):
        raise HTTPException(status_code=401, detail="API key inválida.")


@app.get("/health")
def health() -> dict[str, Any]:
    model_loaded = getattr(app.state, "model", None) is not None
    return {
        "status": "ok" if model_loaded else "loading",
        "model": MODEL_ID,
        "model_loaded": model_loaded,
        "device": device,
        "cuda": device == "cuda",
    }


@app.post("/moderate-image", dependencies=[Depends(require_api_key)])
def moderate_image(file: UploadFile = File(...)) -> dict[str, Any]:
    if file.content_type and not file.content_type.startswith("image/"):
        raise HTTPException(status_code=415, detail="El archivo debe ser una imagen.")

    content = file.file.read(MAX_IMAGE_BYTES + 1)
    if len(content) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=413, detail="La imagen supera el tamaño máximo de 10 MB.")

    try:
        with Image.open(BytesIO(content)) as source:
            image = source.convert("RGB")
            image.load()
    except (UnidentifiedImageError, OSError, DecompressionBombError) as error:
        raise HTTPException(status_code=400, detail="No se pudo leer la imagen.") from error

    processor = app.state.processor
    model = app.state.model
    inputs = processor(
        text=[prompt for _, prompt in PROMPT_LABELS],
        images=image,
        padding="max_length",
        return_tensors="pt",
    ).to(device)

    with torch.inference_mode():
        outputs = model(**inputs)
        probabilities = torch.sigmoid(outputs.logits_per_image)[0]

    scores = {label: 0.0 for label in LABEL_PROMPTS}
    for (label, _), probability in zip(PROMPT_LABELS, probabilities, strict=True):
        scores[label] = max(scores[label], float(probability.item()))
    label = max(RISK_LABELS, key=scores.__getitem__)
    score = scores[label]
    flagged = score >= threshold

    return {
        "flagged": flagged,
        "label": label if flagged else None,
        "score": score,
        "scores": scores,
    }
