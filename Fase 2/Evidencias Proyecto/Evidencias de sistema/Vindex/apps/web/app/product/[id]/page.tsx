import Link from "next/link";
import { notFound } from "next/navigation";
import ProductGallery from "@/components/ProductGallery";
import ProductPurchaseButton from "@/components/cart/ProductPurchaseButton";
import FavoriteButton from "@/components/FavoriteButton";
import ProductReviews from "@/components/reviews/ProductReviews";
import MessageSellerButton from "@/components/messaging/MessageSellerButton";
import { IconArrowRight, IconShieldCheck, IconStar, IconTruck } from "@/components/icons";
import AdminSendToReviewButton from "./AdminSendToReviewButton";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { formatProductPrice, getActiveDiscountPrice, getProductById, getProductImage, getProductStoreName } from "@/lib/supabase/queries";
import { DELIVERY_METHODS, getAvailableDeliveryMethods } from "@/lib/checkout/delivery-options";

export default async function ProductDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const productId = Number(id);

  if (!Number.isFinite(productId)) {
    notFound();
  }

  const product = await getProductById(productId);

  if (!product) {
    notFound();
  }

  const storeName = await getProductStoreName(product);
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  let isAdmin = false;

  if (authError) {
    console.error("No se pudo verificar permisos administrativos en la ficha del producto:", authError.message);
  } else if (user) {
    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("role")
      .eq("id", user.id)
      .maybeSingle();

    if (profileError) {
      console.error("No se pudo consultar el rol administrativo en la ficha del producto:", profileError.message);
    } else {
      isAdmin = profile?.role === "admin";
    }
  }

  const activePrice = getActiveDiscountPrice(product) ?? product.price;
  const originalPrice = product.price ?? activePrice;
  const galleryImages = product.images && product.images.length > 0 ? product.images : [getProductImage(product)];
  const deliverySummary = getAvailableDeliveryMethods([product])
    .map((method) => DELIVERY_METHODS[method].label)
    .join(" · ") || "No hay métodos de entrega disponibles";

  return (
    <main className="min-h-screen bg-background">
      <section className="container-site py-8 sm:py-10">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <nav aria-label="Ruta de navegación" className="flex items-center gap-2 text-sm text-muted-foreground">
            <Link href="/" className="hover:text-foreground">Inicio</Link>
            <span>/</span>
            <Link href="/tienda" className="hover:text-foreground">Tienda</Link>
            <span>/</span>
            <span className="text-foreground">{product.name ?? "Producto"}</span>
          </nav>
          {isAdmin && <AdminSendToReviewButton productId={product.id} />}
        </div>

        <div className="rounded-2xl border border-border bg-surface p-4 sm:p-6 lg:p-8">
          <div className="grid gap-6 lg:grid-cols-[minmax(0,520px)_minmax(0,1fr)] lg:items-start">
          <div>
            <ProductGallery images={galleryImages} alt={product.name ?? "Producto"} />
          </div>

          <div>
            <div className="space-y-6">
              <div>
                <p className="eyebrow">Producto</p>
                <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-foreground sm:text-4xl">
                  {product.name ?? "Producto sin nombre"}
                </h1>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <span className="text-3xl font-extrabold tracking-tight text-foreground">
                  {formatProductPrice(activePrice)}
                </span>
                {activePrice !== null && originalPrice !== null && activePrice !== originalPrice && (
                  <span className="text-lg font-medium text-muted-foreground line-through">
                    {formatProductPrice(product.price)}
                  </span>
                )}
                {product.discount_price && product.offer_ends_at && new Date(product.offer_ends_at).getTime() > Date.now() && (
                  <span className="badge badge-accent">Oferta activa</span>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <ProductPurchaseButton product={product} currentPrice={activePrice} action="buy" />
                <ProductPurchaseButton product={product} currentPrice={activePrice} />
                <MessageSellerButton
                  productId={product.id}
                  sellerId={product.seller_id}
                  saleType={product.sale_type}
                />
                <FavoriteButton productId={product.id} productName={product.name ?? "Producto"} variant="label" />
              </div>

              <div className="rounded-2xl border border-border bg-card p-5">
                <h2 className="text-lg font-semibold text-foreground">Descripción</h2>
                <p className="mt-3 whitespace-pre-line text-sm leading-7 text-muted-foreground">
                  {product.description ?? "Este producto aún no tiene descripción disponible."}
                </p>
              </div>
              
              <div className="space-y-3 rounded-2xl border border-border bg-card p-4">
                {/* 
                <div className="flex items-center gap-3 text-sm text-muted-foreground">
                  <IconShieldCheck className="h-5 w-5 text-brand-700" />
                  <span>Pago seguro con custodia y validación OTP.</span>
                </div>
                */}
                <div className="flex items-center gap-3 text-sm text-muted-foreground">
                  <IconTruck className="h-5 w-5 text-brand-700" />
                  <span>{deliverySummary}</span>
                </div>
                <div className="flex items-center gap-3 text-sm text-muted-foreground">
                  <IconStar className="h-5 w-5 text-brand-700" />
                  <span>{product.condition ?? "Condición no especificada"}</span>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-2xl border border-border bg-card p-4">
                  <p className="text-xs uppercase tracking-[0.2em] text-muted-foreground">Stock</p>
                  <p className="mt-2 text-xl font-bold text-foreground">{product.stock ?? 0}</p>
                </div>
                <div className="rounded-2xl border border-border bg-card p-4">
                  <p className="text-xs uppercase tracking-[0.2em] text-muted-foreground">Tipo</p>
                  <p className="mt-2 text-xl font-bold text-foreground">{product.condition ?? "General"}</p>
                </div>
                <div className="rounded-2xl border border-border bg-card p-4">
                  <p className="text-xs uppercase tracking-[0.2em] text-muted-foreground">Entrega</p>
                  <p className="mt-2 text-sm font-bold text-foreground">
                    {deliverySummary}
                  </p>
                </div>
              </div>
              <p className="text-sm text-muted-foreground">
                Vendedor: <span className="font-medium text-foreground">{product.seller?.full_name || "Vendedor Vindex"}</span>
                {storeName && <> · Tienda: <span className="font-medium text-foreground">{storeName}</span></>}
              </p>
              <ProductReviews
                productId={product.id}
                sellerId={product.seller_id}
                storeId={product.store_id}
              />
            </div>
          </div>
          </div>
        </div>

        <div className="mt-10 flex items-center justify-end gap-4 border-t border-border pt-6">
          <Link href="/tienda" className="inline-flex items-center gap-2 text-sm font-medium text-brand-700 hover:text-brand-800">
            Volver a la tienda
            <IconArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </section>
    </main>
  );
}
