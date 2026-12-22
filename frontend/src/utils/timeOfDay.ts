export interface TimeOfDayConfig {
  key: "breakfast" | "lunch" | "evening" | "dinner";
  label: string;
  headline: string;
  highlightKeywords: readonly string[];
}

/** Current time-of-day minutes since midnight in IST (UTC+05:30). */
export function getIstMinutesNow(now: Date = new Date()): number {
  const utcMinutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  return (utcMinutes + 330) % 1440;
}

export function getTimeOfDayConfig(cityLabel: string, now: Date = new Date()): TimeOfDayConfig {
  const mins = getIstMinutesNow(now);

  // 06:00 - 11:29 IST
  if (mins >= 360 && mins < 690) {
    return {
      key: "breakfast",
      label: "Morning Tiffins",
      headline: "Hot tiffins & breakfast, straight to your door",
      highlightKeywords: ["south indian", "breakfast", "tiffin", "dosa"],
    };
  }
  // 11:30 - 15:59 IST
  if (mins >= 690 && mins < 960) {
    return {
      key: "lunch",
      label: "Lunch Hour",
      headline: "Lunch cravings sorted",
      highlightKeywords: ["biryani", "meals", "combos", "andhra", "north indian"],
    };
  }
  // 16:00 - 18:59 IST
  if (mins >= 960 && mins < 1140) {
    return {
      key: "evening",
      label: "Evening Cravings",
      headline: "Evening snacks, shakes & scoops",
      highlightKeywords: ["cafe", "ice cream", "desserts", "beverages", "pizza"],
    };
  }
  // 19:00 - 05:59 IST
  return {
    key: "dinner",
    label: "Dinner Picks",
    headline: `Dinner feasts from ${cityLabel}'s best kitchens`,
    highlightKeywords: ["mandi", "biryani", "tandoori", "seafood", "arabian", "chinese"],
  };
}

/** Return minutes until close (1..maxWindowMins) when open and closing soon in IST. */
export function minutesUntilClose(
  closesAt?: string | null,
  isOpen?: "OPEN" | "CLOSED",
  now: Date = new Date(),
  maxWindowMins = 45,
): number | null {
  if (isOpen !== "OPEN" || !closesAt) return null;
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(closesAt.trim());
  if (!match) return null;
  const closeMins = Number(match[1]) * 60 + Number(match[2]);
  const nowMins = getIstMinutesNow(now);
  let diff = closeMins - nowMins;
  if (diff < 0 && closeMins < 360) {
    diff += 1440;
  }
  if (diff > 0 && diff <= maxWindowMins) {
    return diff;
  }
  return null;
}

const KNOWN_LOCALITIES: ReadonlyArray<[RegExp, string]> = [
  [/\bkt\s*road\b/i, "KT Road"],
  [/\btata\s*nagar\b/i, "Tata Nagar"],
  [/\bkorlagunta\b/i, "Korlagunta"],
  [/\btiruchan[ou]{1,2}r\s*(?:road|rd|flyover)?\b/i, "Tiruchanoor Rd"],
  [/\bperuru?\b/i, "Peruru"],
  [/\brenigunta\b(?!\s*road)/i, "Renigunta"],
  [/\bmangalam\b/i, "Mangalam"],
];

/** Extract real neighborhood/area from Tirupati & Renigunta street addresses. */
export function extractLocality(address?: string): string | null {
  if (!address || !address.trim()) return null;
  for (const [pattern, label] of KNOWN_LOCALITIES) {
    if (pattern.test(address)) {
      return label;
    }
  }
  const parts = address
    .split(",")
    .map((p) => p.replace(/\s*-\s*\d{6}$/, "").trim())
    .filter((p) => p && !/^andhra pradesh$/i.test(p) && !/^tirupati$/i.test(p));
  return parts[parts.length - 1] || null;
}
