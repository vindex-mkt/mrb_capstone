import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { ImageModerationResult } from "@/lib/moderation";

export const runtime = "nodejs";

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_IMAGES = 5;
const REQUEST_TIMEOUT_MS = 8_000;
const UNAVAILABLE_MESSAGE = "La verificación automática de imagen no estuvo disponible; el producto requiere revisión manual.";

type ImageSource = { blob: Blob; filename: string; contentType: string };

const isImageModerationResult = (value: unknown): value is ImageModerationResult => {
  if (typeof value !== "object" || value === null) return false;
  const result = value as Record<string, unknown>;
  return typeof result.flagged === "boolean"
    && (result.label === null || typeof result.label === "string")
    && typeof result.score === "number"
    && Number.isFinite(result.score)
    && typeof result.scores === "object"
    && result.scores !== null
    && !Array.isArray(result.scores)
    && Object.values(result.scores).every((score) => typeof score === "number" && Number.isFinite(score));
};

const readImage = async (response: Response): Promise<Blob> => {
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.startsWith("image/")) {
    throw new Error("La imagen guardada no tiene un tipo de contenido válido.");
  }

  const contentLength = Number(response.headers.get("content-length") ?? 0);
  if (contentLength > MAX_IMAGE_BYTES) throw new Error("La imagen supera el tamaño máximo.");
  if (!response.body) throw new Error("No se pudo leer la imagen guardada.");

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_IMAGE_BYTES) throw new Error("La imagen supera el tamaño máximo.");
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const imageBytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    imageBytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new Blob([imageBytes.buffer], { type: contentType });
};

const getStoredImage = async (imageUrl: string, signal: AbortSignal): Promise<ImageSource> => {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!supabaseUrl) throw new Error("Falta configurar la URL de Supabase.");

  const storageBase = new URL(supabaseUrl);
  const url = new URL(imageUrl);
  const storagePath = new URL("/storage/v1/object/public/product-images/", storageBase).pathname;
  if (
    url.origin !== storageBase.origin
    || !url.pathname.startsWith(storagePath)
    || url.username
    || url.password
    || url.hash
  ) {
    throw new Error("La imagen no pertenece al almacenamiento público de productos.");
  }

  const response = await fetch(url, { signal, redirect: "error" });
  if (!response.ok) throw new Error("No se pudo descargar una imagen guardada.");
  const blob = await readImage(response);
  return { blob, filename: "product-image", contentType: blob.type };
};

export async function POST(request: Request) {
  const requestOrigin = new URL(request.url).origin;
  if (request.headers.get("origin") !== requestOrigin) {
    return NextResponse.json({ message: "Origen de solicitud no válido." }, { status: 403 });
  }

  try {
    const authClient = await createSupabaseServerClient();
    const { data: { user }, error: authError } = await authClient.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ message: "Inicia sesión para moderar imágenes." }, { status: 401 });
    }
  } catch (error) {
    console.error(
      "No se pudo validar la sesión para moderar imágenes:",
      error instanceof Error ? error.message : "error desconocido",
    );
    return NextResponse.json({ message: "No se pudo validar la sesión." }, { status: 500 });
  }

  const serviceUrl = process.env.MODERATION_SERVICE_URL;
  const apiKey = process.env.MODERATION_API_KEY;
  if (!serviceUrl || !apiKey) {
    console.warn("Falta configurar MODERATION_SERVICE_URL o MODERATION_API_KEY.");
    return NextResponse.json({ available: false, reason: UNAVAILABLE_MESSAGE });
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ message: "No se pudieron leer las imágenes enviadas." }, { status: 400 });
  }

  const uploadedImages = formData.getAll("images");
  if (uploadedImages.some((image) => typeof image === "string")) {
    return NextResponse.json({ message: "El archivo de imagen enviado no es válido." }, { status: 400 });
  }

  let imageUrls: string[] = [];
  const rawImageUrls = formData.get("imageUrls");
  if (rawImageUrls !== null) {
    if (typeof rawImageUrls !== "string") {
      return NextResponse.json({ message: "La lista de imágenes guardadas no es válida." }, { status: 400 });
    }
    try {
      const parsed: unknown = JSON.parse(rawImageUrls);
      if (!Array.isArray(parsed) || !parsed.every((url) => typeof url === "string")) throw new Error();
      imageUrls = parsed;
    } catch {
      return NextResponse.json({ message: "La lista de imágenes guardadas no es válida." }, { status: 400 });
    }
  }

  if (uploadedImages.length + imageUrls.length > MAX_IMAGES) {
    return NextResponse.json({ message: `Se permite moderar hasta ${MAX_IMAGES} imágenes.` }, { status: 400 });
  }

  const sources: ImageSource[] = [];
  for (const image of uploadedImages) {
    if (!(image instanceof File) || !image.type.startsWith("image/") || image.size > MAX_IMAGE_BYTES) {
      return NextResponse.json({ message: "Una de las imágenes no es válida o supera 10 MB." }, { status: 400 });
    }
    sources.push({ blob: image, filename: image.name, contentType: image.type });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    for (const imageUrl of imageUrls) {
      sources.push(await getStoredImage(imageUrl, controller.signal));
    }

    if (sources.length === 0) {
      return NextResponse.json({ available: true, results: [] });
    }

    const endpoint = new URL(`${serviceUrl.replace(/\/+$/, "")}/moderate-image`);
    if (endpoint.protocol !== "http:" && endpoint.protocol !== "https:") {
      throw new Error("MODERATION_SERVICE_URL debe usar HTTP o HTTPS.");
    }

    const results: ImageModerationResult[] = [];
    for (const source of sources) {
      if (controller.signal.aborted) throw new Error("Se agotó el tiempo de espera del servicio de moderación.");
      const body = new FormData();
      body.append("file", source.blob, source.filename);
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "X-API-Key": apiKey },
        body,
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`El servicio de moderación respondió HTTP ${response.status}.`);

      const result: unknown = await response.json();
      if (!isImageModerationResult(result)) {
        throw new Error("El servicio de moderación devolvió una respuesta inválida.");
      }
      results.push(result);
    }

    return NextResponse.json({ available: true, results });
  } catch (error) {
    console.error(
      "La moderación automática de imágenes no está disponible:",
      error instanceof Error ? error.message : "error desconocido",
    );
    return NextResponse.json({ available: false, reason: UNAVAILABLE_MESSAGE });
  } finally {
    clearTimeout(timeout);
  }
}
