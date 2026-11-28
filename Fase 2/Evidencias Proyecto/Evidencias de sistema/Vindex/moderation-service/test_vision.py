import torch
from PIL import Image
from transformers import AutoModel, AutoProcessor

model_id = "google/siglip2-base-patch16-224"
device = "cuda" if torch.cuda.is_available() else "cpu"
dtype = torch.float16 if device == "cuda" else torch.float32

processor = AutoProcessor.from_pretrained(model_id)
model = AutoModel.from_pretrained(model_id, torch_dtype=dtype).to(device)
model.eval()

image = Image.open("gun.png").convert("RGB")
labels = [
    "a firearm, handgun, or rifle",
    "a knife or blade weapon",
    "illegal drugs or substances",
    "a normal everyday product for sale",
]

inputs = processor(text=labels, images=image, padding="max_length", return_tensors="pt").to(device)

with torch.no_grad():
    outputs = model(**inputs)
    probs = torch.sigmoid(outputs.logits_per_image)[0]

for label, score in zip(labels, probs):
    print(f"{label}: {score.item():.3f}")