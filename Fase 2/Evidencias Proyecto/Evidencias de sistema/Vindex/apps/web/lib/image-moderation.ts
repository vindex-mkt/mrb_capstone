import type { ImageModerationBatch, ImageModerationResult } from "@/lib/moderation";

const unavailableReason = "La verificación automática de imagen no estuvo disponible; el producto requiere revisión manual.";

const isImageModerationResult = (value: unknown): value is ImageModerationResult => {
  if (typeof value !== "object" || value === null) return false;
  const result = value as Record<string, unknown>;
  if (
    typeof result.flagged !== "boolean"
    || (result.label !== null && typeof result.label !== "string")
    || typeof result.score !== "number"
    || !Number.isFinite(result.score)
    || typeof result.scores !== "object"
    || result.scores === null
    || Array.isArray(result.scores)
  ) {
    return false;
  }

  return Object.values(result.scores).every((score) => typeof score === "number" && Number.isFinite(score));
};

export async function moderateProductImages({
  files = [],
  imageUrls = [],
}: {
  files?: File[];
  imageUrls?: string[];
}): Promise<ImageModerationBatch> {
  if (files.length === 0 && imageUrls.length === 0) {
    return { available: true, results: [] };
  }

  try {
    const formData = new FormData();
    files.forEach((file) => formData.append("images", file, file.name));
    if (imageUrls.length > 0) formData.append("imageUrls", JSON.stringify(imageUrls));

    const response = await fetch("/api/moderate-image", {
      method: "POST",
      body: formData,
      signal: AbortSignal.timeout(10_000),
    });
    const payload: unknown = await response.json();

    if (
      !response.ok
      || typeof payload !== "object"
      || payload === null
      || !("available" in payload)
      || payload.available !== true
      || !("results" in payload)
      || !Array.isArray(payload.results)
      || payload.results.length !== files.length + imageUrls.length
      || !payload.results.every(isImageModerationResult)
    ) {
      console.error("La verificación automática de imagen no devolvió resultados válidos.");
      return { available: false, reason: unavailableReason };
    }

    return { available: true, results: payload.results };
  } catch (error) {
    console.error(
      "No se pudo contactar el endpoint interno de moderación de imágenes:",
      error instanceof Error ? error.message : "error desconocido",
    );
    return { available: false, reason: unavailableReason };
  }
}
