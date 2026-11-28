export const MODERATION_STATUS = [
  "pending_review",
  "approved",
  "rejected",
  "flagged",
] as const;

export type ModerationStatus = (typeof MODERATION_STATUS)[number];

export const MODERATION_ACTIONS = ["approved", "rejected", "flagged", "resubmitted"] as const;
export type ModerationAction = (typeof MODERATION_ACTIONS)[number];

export type ProductModerationResult = {
  moderationStatus: ModerationStatus;
  reason: string | null;
  signals: Array<{
    detector: "text" | "image" | "category" | "manual";
    category: string;
    result: "matched" | "clear" | "review";
    reason: string;
    score?: number;
    detectorVersion?: string;
  }>;
};

export type ImageModerationResult = {
  flagged: boolean;
  label: string | null;
  score: number;
  scores: Record<string, number>;
};

export type ImageModerationBatch =
  | { available: true; results: ImageModerationResult[] }
  | { available: false; reason: string };

export const RISK_KEYWORDS: Record<string, string[]> = {
  weapon: [
    "arma",
    "armas",
    "arma de fuego",
    "rifle",
    "escopeta",
    "pistola",
    "revólver",
    "fusil",
    "munición",
    "balas",
    "cartuchos",
    "cargador",
    "silenciador",
  ],
  explosive: [
    "granada",
    "explosivo",
    "explosivos",
    "dinamita",
    "c4",
    "trinitrotolueno",
    "bomba",
  ],
  controlled: [
    "droga",
    "drogas",
    "cocaina",
    "marihuana",
    "morfina",
    "opio",
    "lsd",
    "anfetaminas",
    "estupefacientes",
    "contrabando",
  ],
  violence: [
    "ataque",
    "asesinato",
    "cuchillo",
    "navaja",
    "taser",
    "gas pimienta",
    "porra",
    "armas blancas",
  ],
  counterfeit: [
    "falsificado",
    "falsificación",
    "falso",
    "réplica",
    "imitación",
    "clon",
    "pirata",
    "fake",
  ],
};

const PRIORITY_KEYWORDS = [
  "arma de fuego",
  "rifle",
  "escopeta",
  "pistola",
  "revólver",
  "fusil",
  "armas",
  "munición",
  "municiones",
  "balas",
  "cartuchos",
  "silenciador",
  "granada",
  "explosivo",
  "explosivos",
  "dinamita",
  "bomba",
  "c4",
  "trinitrotolueno",
];

const normalizeText = (value: string | null | undefined) =>
  (value ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const includesTerm = (text: string, term: string) => {
  const escapedTerm = normalizeText(term).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^a-z0-9])${escapedTerm}($|[^a-z0-9])`).test(text);
};

const toSignal = (
  detector: "text" | "image" | "category" | "manual",
  category: string,
  result: "matched" | "clear" | "review",
  reason: string,
  detectorVersion?: string,
) => ({
  detector,
  category,
  result,
  reason,
  ...(detectorVersion ? { detectorVersion } : {}),
});

export function analyzeProductTextForModeration({
  title,
  description,
  categoryName,
  tags,
}: {
  title?: string | null;
  description?: string | null;
  categoryName?: string | null;
  tags?: Array<string | null | undefined>;
}): ProductModerationResult {
  const normalizedTitle = normalizeText(title);
  const normalizedDescription = normalizeText(description);
  const normalizedCategory = normalizeText(categoryName);
  const normalizedTags = (tags ?? []).map(normalizeText);
  const combinedText = [normalizedTitle, normalizedDescription, normalizedCategory, ...normalizedTags]
    .map(normalizeText)
    .filter(Boolean)
    .join(" ");

  const signals: ProductModerationResult["signals"] = [];
  const matchedKeys: string[] = [];

  for (const [category, keywords] of Object.entries(RISK_KEYWORDS)) {
    const matches = keywords.filter((keyword) => includesTerm(combinedText, keyword));
    if (matches.length > 0) {
      matchedKeys.push(category);
      signals.push(
        toSignal(
          "text",
          category,
          "matched",
          `Coincidencia en texto: ${matches.slice(0, 3).join(", ")}`,
          "text-v1",
        ),
      );
    }
  }

  if (combinedText.length === 0) {
    return {
      moderationStatus: "approved",
      reason: "No se detectaron parámetros de riesgo.",
      signals: [toSignal("text", "safe", "clear", "No se detectaron parámetros de riesgo.", "text-v1")],
    };
  }

  const isBookOrEducationalContent =
    /\b(libro|libros|novela|manual|documental|historia)\b/.test(normalizedTitle)
    || /\b(libros|literatura|educacion)\b/.test(normalizedCategory);
  const isPriorityMatch = PRIORITY_KEYWORDS.some((keyword) => includesTerm(combinedText, keyword));

  if (matchedKeys.length > 0 && !isBookOrEducationalContent) {
    return {
      moderationStatus: isPriorityMatch ? "flagged" : "pending_review",
      reason: isPriorityMatch
        ? "Se detectó un parámetro de alto riesgo; requiere revisión prioritaria."
        : "Se detectaron parámetros de riesgo que requieren revisión manual.",
      signals,
    };
  }

  return {
    moderationStatus: "approved",
    reason: "No se detectaron parámetros de riesgo.",
    signals: [toSignal("text", "safe", "clear", "No se detectaron parámetros de riesgo.", "text-v1")],
  };
}

export function combineProductModerationResults(
  textResult: ProductModerationResult,
  imageResult: ImageModerationBatch,
): ProductModerationResult {
  if (imageResult.available && imageResult.results.length === 0) return textResult;

  const imageSignals: ProductModerationResult["signals"] = imageResult.available
    ? imageResult.results.map((result) => {
        const category = result.label ?? "safe";
        const reason = result.flagged
          ? `Imagen sospechosa: ${category} (score ${result.score.toFixed(2)}).`
          : `Imagen sin detecciones sobre el umbral (score máximo ${result.score.toFixed(2)}).`;
        return {
          detector: "image",
          category,
          result: result.flagged ? "matched" : "clear",
          reason,
          score: result.score,
          detectorVersion: "siglip2-base-patch16-224",
        };
      })
    : [{
        detector: "image",
        category: "automatic_verification_unavailable",
        result: "review",
        reason: imageResult.reason,
        detectorVersion: "siglip2-base-patch16-224",
      }];

  const textReasons = textResult.signals
    .filter((signal) => signal.detector === "text" && signal.result === "matched")
    .map((signal) => signal.reason);
  const imageReasons = imageSignals
    .filter((signal) => signal.result !== "clear")
    .map((signal) => signal.reason);
  const reasons = [
    ...(textReasons.length > 0 ? textReasons : textResult.moderationStatus !== "approved" && textResult.reason
      ? [textResult.reason]
      : []),
    ...imageReasons,
  ];

  const moderationStatus: ModerationStatus = textResult.moderationStatus === "flagged"
    ? "flagged"
    : textResult.moderationStatus !== "approved"
      || imageSignals.some((signal) => signal.result === "matched" || signal.result === "review")
      ? "pending_review"
      : "approved";

  return {
    moderationStatus,
    reason: reasons.length > 0 ? reasons.join(" ") : textResult.reason,
    signals: [...textResult.signals, ...imageSignals],
  };
}

export function isProductPubliclyVisible(product: {
  status?: boolean | string | null;
  moderation_status?: string | null;
} | null | undefined): boolean {
  return Boolean(product?.status === "active" || product?.status === true || product?.status === "true")
    && product?.moderation_status === "approved";
}
