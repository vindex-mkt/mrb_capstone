# Arquitectura

## Tipo de arquitectura

El proyecto utiliza una arquitectura de Monorepo con aplicaciones
independientes y paquetes compartidos.

## Aplicaciones

Web
→ Next.js

Mobile
→ React Native + Expo

Backend
→ NestJS

## Comunicación

Web / Mobile
↓
REST API
↓
NestJS

Web / Mobile
↓
WebSocket
↓
NestJS

## Moderación de productos

Se mantiene el estado comercial existente en `products.status` para no romper la lógica actual de publicación y comercio. Además, se incorpora un estado de moderación separado basado en `products.moderation_status` con los valores `pending_review`, `approved`, `rejected` y `flagged`.

El flujo es:

- Una regla textual valida título, descripción, categoría y etiquetas antes de publicar.
- Un microservicio Python con FastAPI ejecuta `google/siglip2-base-patch16-224` para las imágenes. Next.js lo invoca desde una ruta interna autenticada; la clave del servicio permanece en el servidor.
- Si texto e imágenes pasan y el servicio de imágenes responde, el producto queda `approved` y se publica automáticamente cuando el vendedor eligió publicarlo (estado comercial activo).
- Una coincidencia sospechosa en el texto o en una imagen deja el producto oculto y pendiente de revisión; las coincidencias textuales de alto riesgo mantienen el estado `flagged` para priorizar la revisión.
- Si el servicio de imágenes no está configurado o no responde dentro del plazo, el producto no se bloquea: queda oculto en `pending_review` con la indisponibilidad registrada como motivo.
- En alta y edición se guardan las señales automáticas en `product_detection_results` cuando corresponde y el motivo agregado en `products.moderation_reason`.
- La detección automática no rechaza productos: el administrador revisa la cola en `/admin/moderation` y decide aprobar, marcar o rechazar.
- En la cola de moderación, las imágenes y el detalle se previsualizan dentro de la vista administrativa; el orden es cronológico por llegada automática o envío manual a revisión.
- En la ficha de una publicación activa, los administradores también pueden enviarla directamente a revisión prioritaria; la acción usa la RPC protegida `moderate_product`.
- Un producto aprobado solo aparece si también está comercialmente activo; la ficha pública y la sala de subasta validan ambos estados incluso al abrir un ID directo.
- El historial de decisiones se guarda en `product_moderation_reviews` para conservar trazabilidad y futuras integraciones con IA.

El servicio Python se levanta desde `moderation-service` con `.venv\Scripts\python.exe -m uvicorn main:app --host 0.0.0.0 --port 8001`. En desarrollo, `apps/web/.env.local` debe definir `MODERATION_SERVICE_URL` y `MODERATION_API_KEY`; en producción, se configuran como variables de entorno de Vercel. El mismo valor secreto de `MODERATION_API_KEY` se configura en el `.env` del microservicio, junto con `MODERATION_THRESHOLD`.