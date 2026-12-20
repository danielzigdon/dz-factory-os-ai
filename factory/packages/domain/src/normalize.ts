// A-01 normalization. Pure functions, no I/O.

/** Israeli ID / company-number check digit (weights 1,2 alternating, digit sum % 10 === 0). */
export function isValidIsraeliId(nineDigits: string): boolean {
  if (!/^\d{9}$/.test(nineDigits) || /^0+$/.test(nineDigits)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    const n = Number(nineDigits[i]) * ((i % 2) + 1);
    sum += n > 9 ? n - 9 : n;
  }
  return sum % 10 === 0;
}

export function normalizeBusinessId(raw: string | null | undefined): { valid: string | null; raw: string | null } {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return { valid: null, raw: null };
  const digits = trimmed.replace(/\D/g, "");
  if (!digits || digits.length > 9) return { valid: null, raw: trimmed };
  const padded = digits.padStart(9, "0");
  return { valid: isValidIsraeliId(padded) ? padded : null, raw: trimmed };
}

/** Israeli numbers to E.164 (+972…). Returns null when the number cannot be parsed as Israeli. */
export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let d = raw.replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("972")) d = d.slice(3);
  else if (d.startsWith("0")) d = d.slice(1);
  else return null;
  if (d.startsWith("0")) d = d.slice(1);
  // Israeli national significant numbers: 8 digits (landline) or 9 digits (mobile/VoIP).
  if (!/^[2-9]\d{7,8}$/.test(d)) return null;
  return `+972${d}`;
}

export function normalizeEmail(raw: string | null | undefined): string | null {
  const e = raw?.trim().toLowerCase() ?? "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return null;
  return e;
}
