"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Dialog } from "@base-ui/react/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useToast } from "@/components/ToastProvider";
import { createClient } from "@/lib/supabase/client";
import { DELIVERY_METHODS } from "@/lib/checkout/delivery-options";
import type { ModerationAction, ModerationStatus } from "@/lib/moderation";

type ProductReview = {
  id: number;
  name: string | null;
  description: string | null;
  images: string[] | null;
  price: number | null;
  starting_price: number | null;
  discount_price: number | null;
  sale_type: string | null;
  stock: number | null;
  condition: string | null;
  shipping_available: boolean | null;
  pickup_available: boolean | null;
  moderation_status: ModerationStatus;
  moderation_reason: string | null;
  created_at: string | null;
  moderated_at: string | null;
};

const getQueueArrivalTime = (product: ProductReview) => {
  const timestamp = product.moderated_at ?? product.created_at;
  if (!timestamp) return Number.MAX_SAFE_INTEGER;

  const parsed = new Date(timestamp).getTime();
  return Number.isFinite(parsed) ? parsed : Number.MAX_SAFE_INTEGER;
};

const formatModerationPrice = (price: number | null) =>
  price === null
    ? "Sin precio definido"
    : new Intl.NumberFormat("es-CL", {
        style: "currency",
        currency: "CLP",
        maximumFractionDigits: 0,
      }).format(price);

const statusBadgeMap: Record<ModerationStatus, string> = {
  pending_review: "bg-amber-100 text-amber-800",
  approved: "bg-emerald-100 text-emerald-800",
  rejected: "bg-red-100 text-red-800",
  flagged: "bg-orange-100 text-orange-800",
};

const moderationLabel: Record<ModerationStatus, string> = {
  pending_review: "Pendiente",
  approved: "Aprobado",
  rejected: "Rechazado",
  flagged: "Marcado",
};

const getErrorMessage = (error: unknown) => {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null) {
    const result = error as { message?: unknown; details?: unknown; hint?: unknown; code?: unknown };
    const message = typeof result.message === "string" ? result.message : "No se pudo guardar la decisión.";
    const details = typeof result.details === "string" ? result.details : null;
    const hint = typeof result.hint === "string" ? result.hint : null;
    const code = typeof result.code === "string" ? `Código: ${result.code}.` : null;
    return [message, details, hint, code].filter(Boolean).join(" ");
  }
  return "No se pudo guardar la decisión.";
};

export default function ModerationAdminPage() {
  const router = useRouter();
  const supabase = createClient();
  const { showToast } = useToast();
  const [authorized, setAuthorized] = useState(false);
  const [checkingAccess, setCheckingAccess] = useState(true);
  const [accessError, setAccessError] = useState("");
  const [products, setProducts] = useState<ProductReview[]>([]);
  const [loading, setLoading] = useState(true);
  const [decisionText, setDecisionText] = useState<Record<number, string>>({});
  const [busyId, setBusyId] = useState<number | null>(null);
  const [previewProduct, setPreviewProduct] = useState<ProductReview | null>(null);

  useEffect(() => {
    let current = true;

    const verifyAdmin = async () => {
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (!current) return;
      if (authError || !user) {
        router.replace("/login?next=%2Fadmin%2Fmoderation");
        return;
      }

      const { data: profile, error: profileError } = await supabase
        .from("profiles")
        .select("role")
        .eq("id", user.id)
        .maybeSingle();

      if (!current) return;
      if (profileError) {
        setAccessError(`No se pudo consultar tu perfil: ${profileError.message}`);
        setCheckingAccess(false);
        return;
      }

      if (profile?.role !== "admin") {
        setAccessError(profile ? `Tu perfil tiene el rol "${profile.role ?? "sin rol"}". Se requiere "admin".` : "No se encontró un perfil asociado a tu usuario.");
        setCheckingAccess(false);
        return;
      }

      setAuthorized(true);
      setCheckingAccess(false);
    };

    void verifyAdmin();
    return () => {
      current = false;
    };
  }, [router, supabase]);

  useEffect(() => {
    if (!authorized) return;

    let current = true;
    const loadQueue = async () => {
      const { data, error } = await supabase
        .from("products")
        .select(
          "id, name, description, images, price, starting_price, discount_price, sale_type, stock, condition, shipping_available, pickup_available, moderation_status, moderation_reason, created_at, moderated_at",
        )
        .or("moderation_status.eq.pending_review,moderation_status.eq.flagged,moderation_status.eq.rejected")
        .order("created_at", { ascending: false })
        .order("id", { ascending: false });

      if (!current) return;
      if (error) {
        showToast(`No se pudo cargar la cola de moderación: ${error.message}`, "error");
      } else {
        const queue = (data ?? []) as ProductReview[];
        queue.sort((left, right) =>
          getQueueArrivalTime(right) - getQueueArrivalTime(left) || right.id - left.id,
        );
        setProducts(queue);
      }
      setLoading(false);
    };

    void loadQueue();
    return () => {
      current = false;
    };
  }, [authorized, showToast, supabase]);

  const counts = useMemo(() => ({
    pending: products.filter((product) => product.moderation_status === "pending_review").length,
    flagged: products.filter((product) => product.moderation_status === "flagged").length,
    rejected: products.filter((product) => product.moderation_status === "rejected").length,
  }), [products]);

  const decide = async (productId: number, action: ModerationAction) => {
    const product = products.find((item) => item.id === productId);
    const defaultReason = action === "approved" ? "" : product?.moderation_reason ?? "";
    const reason = (decisionText[productId] ?? defaultReason).trim();
    if (action === "rejected" && !reason) {
      showToast("Indica el motivo para rechazar este producto.", "error");
      return;
    }

    setBusyId(productId);

    try {
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError || !user) {
        router.replace("/login?next=%2Fadmin%2Fmoderation");
        return;
      }

      const { error } = await supabase.rpc("moderate_product", {
        p_product_id: productId,
        p_action: action,
        p_reason: reason,
      });
      if (error) throw error;

      setProducts((current) => current.filter((product) => product.id !== productId));
      setDecisionText((current) => {
        const next = { ...current };
        delete next[productId];
        return next;
      });
      showToast(`Producto ${action === "approved" ? "aprobado" : action === "rejected" ? "rechazado" : "marcado para revisión prioritaria"}.`, "success");
    } catch (error) {
      showToast(getErrorMessage(error), "error");
    } finally {
      setBusyId(null);
    }
  };

  if (checkingAccess) {
    return <section className="container-site py-12"><p role="status" className="text-sm text-muted-foreground">Verificando permisos...</p></section>;
  }

  if (!authorized) {
    return (
      <section className="container-site py-12">
        <Card className="max-w-xl rounded-xl border-border bg-surface shadow-none">
          <CardHeader>
            <CardTitle>Acceso denegado</CardTitle>
            <CardDescription>{accessError || "Tu usuario no tiene permisos para moderar productos."}</CardDescription>
          </CardHeader>
        </Card>
      </section>
    );
  }

  return (
    <main className="container-site space-y-6 py-8 sm:py-10">
      <header className="space-y-3">
        <p className="eyebrow">Moderación</p>
        <h1 className="text-3xl font-bold text-foreground">Revisión previa de productos</h1>
        <p className="text-sm text-muted-foreground">Los productos en espera, marcados o rechazados no aparecen públicamente hasta que un administrador decida.</p>
      </header>

      <section className="grid gap-4 md:grid-cols-3">
        <Card className="rounded-xl border-border bg-surface shadow-none">
          <CardHeader>
            <CardTitle>Pendientes</CardTitle>
          </CardHeader>
          <CardContent><p className="text-3xl font-bold text-foreground">{counts.pending}</p></CardContent>
        </Card>
        <Card className="rounded-xl border-border bg-surface shadow-none">
          <CardHeader>
            <CardTitle>Marcados</CardTitle>
          </CardHeader>
          <CardContent><p className="text-3xl font-bold text-foreground">{counts.flagged}</p></CardContent>
        </Card>
        <Card className="rounded-xl border-border bg-surface shadow-none">
          <CardHeader>
            <CardTitle>Rechazados</CardTitle>
          </CardHeader>
          <CardContent><p className="text-3xl font-bold text-foreground">{counts.rejected}</p></CardContent>
        </Card>
      </section>

      {loading ? (
        <p role="status" className="text-sm text-muted-foreground">Cargando productos por revisar...</p>
      ) : products.length === 0 ? (
        <Card className="rounded-xl border-border bg-surface shadow-none">
          <CardContent className="py-10 text-center text-sm text-muted-foreground">No hay productos pendientes de revisión.</CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {products.map((product) => (
            <Card key={product.id} className="rounded-xl border-border bg-surface shadow-none">
              <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="flex min-w-0 items-start gap-4">
                  <button
                    type="button"
                    onClick={() => setPreviewProduct(product)}
                    aria-label={`Ver publicación de ${product.name ?? `producto ${product.id}`}`}
                    className="flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted text-xs text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
                  >
                    {product.images?.[0] ? (
                      <img
                        src={product.images[0]}
                        alt=""
                        loading="lazy"
                        className="size-full object-cover"
                      />
                    ) : (
                      "Sin foto"
                    )}
                  </button>
                  <div className="min-w-0">
                    <CardTitle className="text-lg text-foreground">
                      <button
                        type="button"
                        onClick={() => setPreviewProduct(product)}
                        className="text-left hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
                      >
                        {product.name ?? `Producto #${product.id}`}
                      </button>
                    </CardTitle>
                    <CardDescription className="mt-2 text-sm text-muted-foreground">
                      En cola: {getQueueArrivalTime(product) !== Number.MAX_SAFE_INTEGER
                        ? new Date(getQueueArrivalTime(product)).toLocaleString("es-CL")
                        : "Sin información"}
                    </CardDescription>
                    <button
                      type="button"
                      onClick={() => setPreviewProduct(product)}
                      className="mt-2 text-sm font-semibold text-brand-700 hover:text-brand-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
                    >
                      Ver publicación
                    </button>
                  </div>
                </div>
                <Badge className={statusBadgeMap[product.moderation_status]}>{moderationLabel[product.moderation_status]}</Badge>
              </CardHeader>
              <CardContent className="space-y-4">
                <textarea
                  value={decisionText[product.id] ?? product.moderation_reason ?? ""}
                  onChange={(event) => setDecisionText((current) => ({ ...current, [product.id]: event.target.value }))}
                  rows={3}
                  className="w-full rounded-md border border-input bg-background p-3 text-sm text-foreground shadow-sm"
                  placeholder="Describe el motivo de la decisión de moderación..."
                />
                <div className="flex flex-wrap gap-2">
                  <Button type="button" onClick={() => decide(product.id, "approved")} disabled={busyId === product.id}>
                    {busyId === product.id ? "Guardando..." : "Aprobar"}
                  </Button>
                  <Button type="button" variant="secondary" onClick={() => decide(product.id, "flagged")} disabled={busyId === product.id}>
                    Marcar prioridad
                  </Button>
                  <Button type="button" variant="destructive" onClick={() => decide(product.id, "rejected")} disabled={busyId === product.id}>
                    Rechazar
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog.Root
        open={previewProduct !== null}
        onOpenChange={(open) => {
          if (!open) setPreviewProduct(null);
        }}
      >
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 z-[80] bg-black/50 backdrop-blur-sm" />
          <Dialog.Popup className="fixed left-1/2 top-1/2 z-[80] max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-3xl -translate-x-1/2 -translate-y-1/2 space-y-5 overflow-y-auto rounded-2xl border border-border bg-surface p-5 text-foreground shadow-xl sm:p-6">
            {previewProduct && (
              <>
                <header className="flex items-start justify-between gap-4">
                  <div>
                    <Dialog.Title className="text-xl font-semibold">
                      {previewProduct.name ?? `Producto #${previewProduct.id}`}
                    </Dialog.Title>
                    <Dialog.Description className="mt-1 text-sm text-muted-foreground">
                      Vista privada de moderación. Esta publicación no se está mostrando al público.
                    </Dialog.Description>
                  </div>
                  <Dialog.Close render={<Button type="button" variant="outline">Cerrar</Button>} />
                </header>

                {previewProduct.images?.length ? (
                  <div className="grid gap-3 sm:grid-cols-2">
                    {previewProduct.images.map((image, index) => (
                      <img
                        key={`${image}-${index}`}
                        src={image}
                        alt={`Imagen ${index + 1} de ${previewProduct.name ?? "la publicación"}`}
                        loading="lazy"
                        className="aspect-[4/3] w-full rounded-xl border border-border bg-muted object-contain"
                      />
                    ))}
                  </div>
                ) : (
                  <p className="rounded-xl border border-border bg-muted p-8 text-center text-sm text-muted-foreground">
                    Esta publicación no tiene imágenes disponibles.
                  </p>
                )}

                <dl className="grid gap-3 rounded-xl border border-border bg-background p-4 sm:grid-cols-2">
                  <div>
                    <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      {previewProduct.sale_type === "auction" ? "Precio inicial" : "Precio"}
                    </dt>
                    <dd className="mt-1 font-semibold text-foreground">
                      {formatModerationPrice(
                        previewProduct.sale_type === "auction"
                          ? previewProduct.starting_price
                          : previewProduct.price,
                      )}
                    </dd>
                  </div>
                  {previewProduct.discount_price !== null && (
                    <div>
                      <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Precio de oferta</dt>
                      <dd className="mt-1 font-semibold text-foreground">
                        {formatModerationPrice(previewProduct.discount_price)}
                      </dd>
                    </div>
                  )}
                  <div>
                    <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Tipo de venta</dt>
                    <dd className="mt-1 font-semibold text-foreground">
                      {previewProduct.sale_type === "auction" ? "Subasta" : "Venta directa"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Stock</dt>
                    <dd className="mt-1 font-semibold text-foreground">{previewProduct.stock ?? "No informado"}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Condición</dt>
                    <dd className="mt-1 font-semibold text-foreground">{previewProduct.condition ?? "No informado"}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Entrega</dt>
                    <dd className="mt-1 break-words text-sm font-semibold text-foreground">
                      {[
                        previewProduct.shipping_available ? DELIVERY_METHODS.standard.label : null,
                        previewProduct.pickup_available ? DELIVERY_METHODS.pickup.label : null,
                      ].filter(Boolean).join(" · ") || "No informado"}
                    </dd>
                  </div>
                </dl>

                <section className="space-y-2">
                  <h3 className="font-semibold text-foreground">Descripción</h3>
                  <p className="whitespace-pre-wrap rounded-xl border border-border bg-background p-4 text-sm leading-6 text-muted-foreground">
                    {previewProduct.description?.trim() || "La publicación no incluye una descripción."}
                  </p>
                </section>
              </>
            )}
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </main>
  );
}
