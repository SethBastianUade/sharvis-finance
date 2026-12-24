/** Lower case, accents and ñ folded to plain letters, trimmed: what a text search compares. */
export const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
