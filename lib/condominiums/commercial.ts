const COMMERCIAL_NAME_PATTERNS = [
  /tangar[aá]/i,
  /palmeiras[\s-]*loja/i,
  /jo[aã]o[\s-]*de[\s-]*barro/i,
];

export function isCommercialCondominium(condominium: {
  name?: string | null;
  slug?: string | null;
  isCommercial?: boolean | null;
}): boolean {
  if (condominium.isCommercial) {
    return true;
  }

  const text = `${condominium.name ?? ""} ${condominium.slug ?? ""}`.replace(/-/g, " ");
  return COMMERCIAL_NAME_PATTERNS.some((pattern) => pattern.test(text));
}
