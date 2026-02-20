export type TariffPlan = "flash";

const DEFAULT_TARIFF_PLAN: TariffPlan = "flash";

const TARIFF_TO_GEMINI_MODEL: Record<TariffPlan, string> = {
  flash: "gemini-2.5-flash"
};

export function resolveCurrentTariffPlan(): TariffPlan {
  return DEFAULT_TARIFF_PLAN;
}

export function resolveGeminiModelForTariff(plan: TariffPlan): string {
  return TARIFF_TO_GEMINI_MODEL[plan];
}

export function resolveGeminiModelForCurrentTariff(): string {
  return resolveGeminiModelForTariff(resolveCurrentTariffPlan());
}


