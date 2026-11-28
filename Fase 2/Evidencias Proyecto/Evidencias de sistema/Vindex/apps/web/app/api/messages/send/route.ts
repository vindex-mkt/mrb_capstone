import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isSameOrigin(request: NextRequest) {
  if (request.headers.get("sec-fetch-site") === "cross-site") return false;

  const origin = request.headers.get("origin");
  if (!origin) return true;

  try {
    return new URL(origin).origin === request.nextUrl.origin;
  } catch {
    return false;
  }
}

export async function POST(request: NextRequest) {
  if (!isSameOrigin(request)) {
    return NextResponse.json({ message: "Solicitud no permitida." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ message: "La solicitud no contiene JSON válido." }, { status: 400 });
  }

  if (!isRecord(body)) {
    return NextResponse.json({ message: "Los datos del mensaje no son válidos." }, { status: 400 });
  }

  const conversationId = body.conversationId;
  const content = typeof body.content === "string" ? body.content.trim() : "";
  if (
    typeof conversationId !== "number" ||
    !Number.isSafeInteger(conversationId) ||
    conversationId <= 0 ||
    content.length === 0 ||
    content.length > 4000
  ) {
    return NextResponse.json({ message: "El mensaje o la conversación no son válidos." }, { status: 400 });
  }

  const authClient = await createSupabaseServerClient();
  const { data: { user }, error: authError } = await authClient.auth.getUser();
  if (authError || !user) {
    return NextResponse.json({ message: "Inicia sesión para enviar mensajes." }, { status: 401 });
  }

  const { data: conversation, error: conversationError } = await authClient
    .from("conversations")
    .select("id, buyer_id, seller_id")
    .eq("id", conversationId)
    .maybeSingle();

  if (conversationError) {
    console.error("No se pudo verificar la conversación antes de moderar el mensaje:", conversationError.message);
    return NextResponse.json({ message: "No pudimos verificar la conversación." }, { status: 500 });
  }
  if (!conversation || (conversation.buyer_id !== user.id && conversation.seller_id !== user.id)) {
    return NextResponse.json({ message: "No tienes acceso a esta conversación." }, { status: 403 });
  }

  const apiKey = process.env.OPENAI_KEY;
  if (!apiKey) {
    console.error("Falta configurar OPENAI_KEY para moderar mensajes.");
    return NextResponse.json({ message: "El filtro de seguridad no está disponible. Inténtalo más tarde." }, { status: 503 });
  }

  let moderationResponse: Response;
  try {
    moderationResponse = await fetch("https://api.openai.com/v1/moderations", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "omni-moderation-latest",
        input: content,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });
  } catch (error) {
    console.error("No se pudo contactar el servicio de moderación de OpenAI:", error);
    return NextResponse.json({ message: "No pudimos revisar el mensaje. Inténtalo nuevamente." }, { status: 503 });
  }

  if (!moderationResponse.ok) {
    console.error("El servicio de moderación de OpenAI respondió con un error:", moderationResponse.status);
    return NextResponse.json({ message: "No pudimos revisar el mensaje. Inténtalo nuevamente." }, { status: 503 });
  }

  let moderation: unknown;
  try {
    moderation = await moderationResponse.json();
  } catch (error) {
    console.error("El servicio de moderación de OpenAI devolvió una respuesta inválida:", error);
    return NextResponse.json({ message: "No pudimos revisar el mensaje. Inténtalo nuevamente." }, { status: 502 });
  }

  if (!isRecord(moderation) || !Array.isArray(moderation.results)) {
    console.error("La respuesta de moderación no incluyó el resultado esperado.");
    return NextResponse.json({ message: "No pudimos revisar el mensaje. Inténtalo nuevamente." }, { status: 502 });
  }

  const result = moderation.results[0];
  if (!isRecord(result) || typeof result.flagged !== "boolean") {
    console.error("La respuesta de moderación no incluyó el resultado esperado.");
    return NextResponse.json({ message: "No pudimos revisar el mensaje. Inténtalo nuevamente." }, { status: 502 });
  }
  if (result.flagged) {
    return NextResponse.json({ flagged: true });
  }

  const { data: message, error: insertError } = await authClient
    .from("messages")
    .insert({
      conversation_id: conversationId,
      sender_id: user.id,
      content,
    })
    .select("id, conversation_id, sender_id, content, created_at")
    .single();

  if (insertError) {
    console.error("No se pudo guardar el mensaje moderado:", insertError.message);
    return NextResponse.json({ message: "No se pudo enviar el mensaje. Inténtalo nuevamente." }, { status: 500 });
  }

  return NextResponse.json({ flagged: false, message });
}
