export type LocationArea = "Uptown" | "Middletown" | "Downtown" | "Other";

export const locationOptions: Record<LocationArea, string[]> = {
  Uptown: [
    "Main Gate",
    "New Horizon",
    "Gym",
    "Marquee",
    "Bronze Annex 1",
    "Bronze Annex 2",
    "Uptown Classrooms",
    "Uptown Gazebos",
    "College of Applied Sciences",
    "ELT",
    "Uptown Labs",
    "Bread and Water Factory",
    "Field",
    "Senate Building",
    "Clinic",
    "Adenuga",
    "Wema",
    "Back of Wema",
    "Female Silver",
    "Male Silver 1",
    "Male Bronze",
  ],
  Middletown: [
    "Emerald 1",
    "Emerald 2",
    "Engineering Annex 1, 2, 3",
    "Hall B",
    "Emerald 3",
    "LT 1",
    "LT 2",
    "BUPF LT",
    "College of Engineering",
    "Hall D",
    "Colenvs Building",
    "Colmans Building",
  ],
  Downtown: ["Silver 2", "Silver 3", "New Hall Male", "New Hall Female", "JAC"],
  Other: ["Other / Not listed"],
};

export type HostelAccount = {
  bank: string;
  accountName: string;
  accountNumber: string;
  badge: string;
};

export const hostelAccounts: Record<LocationArea, HostelAccount> = {
  Uptown: {
    bank: "Kuda MFB",
    accountName: "Campus Co Enterprise",
    accountNumber: "3003135742",
    badge: "Uptown",
  },
  Middletown: {
    bank: "Kuda MFB",
    accountName: "Campus Co Enterprise - Hall B",
    accountNumber: "3004376180",
    badge: "Middletown · Hall B",
  },
  Downtown: {
    bank: "Kuda MFB",
    accountName: "Campus Co Enterprise - Silver 2",
    accountNumber: "3004418439",
    badge: "Downtown · Silver 2",
  },
  Other: {
    bank: "Kuda MFB",
    accountName: "Campus Co Enterprise - Hall B",
    accountNumber: "3004376180",
    badge: "Middletown · Default",
  },
};

export function getHostelAccount(area: LocationArea | string, _location?: string): HostelAccount {
  if (area === "Other" || !(area in hostelAccounts)) {
    return hostelAccounts.Other;
  }
  return hostelAccounts[area as LocationArea] ?? hostelAccounts.Other;
}

export const pricing = {
  mono: 100,
  monoNight: 150,
  colorLight: 150,
  colorHeavy: 200,
  duplexMono: 70,
  duplexMonoNight: 100,
  duplexColor: 150,
  binding: 500,
};

// Night curfew window: orders placed between 10pm and 8am use the night B&W rates.
export const NIGHT_RATE_START_HOUR = 22; // 10pm
export const NIGHT_RATE_END_HOUR = 8; // 8am

/** Returns the current hour in West Africa Time (Africa/Lagos, UTC+1, no DST). */
export function getLagosHour(date: Date = new Date()): number {
  try {
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: "Africa/Lagos",
      hour: "numeric",
      hourCycle: "h23",
    });
    const parsed = parseInt(formatter.format(date), 10);
    if (!Number.isNaN(parsed)) return parsed;
  } catch {
    // fallback if Intl timeZone is unsupported
  }
  return (date.getUTCHours() + 1) % 24;
}

export function isNightRate(date: Date = new Date()): boolean {
  const hour = getLagosHour(date);
  return hour >= NIGHT_RATE_START_HOUR || hour < NIGHT_RATE_END_HOUR;
}

/** B&W per-page rate for the given sides, at day or night pricing. */
export function monoPageRate(sides: Sides, night: boolean): number {
  if (sides === "duplex") return night ? pricing.duplexMonoNight : pricing.duplexMono;
  return night ? pricing.monoNight : pricing.mono;
}

export type DeliveryTier = "standard" | "express";
export type Fulfilment = "collection" | DeliveryTier;

export const deliveryTiers: Record<
  DeliveryTier,
  { label: string; fee: number; minMinutes: number; maxMinutes: number }
> = {
  standard: { label: "Standard", fee: 0, minMinutes: 30, maxMinutes: 60 },
  express: { label: "Express", fee: 200, minMinutes: 15, maxMinutes: 30 },
};

export function deliveryFee(fulfilment: Fulfilment): number {
  return fulfilment === "collection" ? 0 : deliveryTiers[fulfilment].fee;
}

export function deliveryEta(fulfilment: Fulfilment): string {
  if (fulfilment === "collection") return "Ready when notified";
  const tier = deliveryTiers[fulfilment];
  return `${tier.minMinutes}–${tier.maxMinutes} min`;
}

export function parsePageSelection(input: string, pageCount: number) {
  const value = input.trim().toLowerCase();
  if (!value || value === "all") {
    return Array.from({ length: Math.max(1, pageCount) }, (_, index) => index + 1);
  }

  const pages = new Set<number>();
  for (const part of value.split(",")) {
    const range = part.trim().match(/^(\d+)\s*-\s*(\d+)$/);
    if (range) {
      const first = Number(range[1]);
      const last = Number(range[2]);
      for (let page = Math.min(first, last); page <= Math.max(first, last); page += 1) {
        if (page >= 1 && page <= pageCount) pages.add(page);
      }
      continue;
    }
    const page = Number(part.trim());
    if (Number.isInteger(page) && page >= 1 && page <= pageCount) pages.add(page);
  }
  const result = [...pages].sort((left, right) => left - right);
  return result.length > 0
    ? result
    : Array.from({ length: Math.max(1, pageCount) }, (_, i) => i + 1);
}

export type ColorMode = "keep" | "mono";
export type Sides = "single" | "duplex";

export type QuoteFileInput = {
  id: string;
  status: string;
  pages: number;
  colorCoverage: number[];
  inkCoverage?: number[];
  pageSelection: string;
  copies: number;
  colorMode: ColorMode;
  sides: Sides;
  stapled: boolean;
  bound: boolean;
};

export type FileQuote = {
  id: string;
  selectedCount: number;
  copies: number;
  printedPages: number;
  bwPages: number;
  lightColorPages: number;
  heavyColorPages: number;
  sheets: number;
  printCost: number;
  bindingCost: number;
  totalCost: number;
  sides: Sides;
  stapled: boolean;
  bound: boolean;
};

export type Quote = {
  blackAndWhitePages: number;
  lightColorPages: number;
  heavyColorPages: number;
  copyPages: number;
  physicalSheets: number;
  printCost: number;
  finishingCost: number;
  total: number;
  anyStapled: boolean;
  anyBound: boolean;
  anyDuplex: boolean;
  /** True when the quote was priced inside the 10pm–8am night window. */
  night: boolean;
  perFile: FileQuote[];
};

export function computeQuote(files: QuoteFileInput[], night: boolean = isNightRate()): Quote {
  let blackAndWhitePages = 0;
  let lightColorPages = 0;
  let heavyColorPages = 0;
  let copyPages = 0;
  let physicalSheets = 0;
  let printCost = 0;
  let finishingCost = 0;
  let anyStapled = false;
  let anyBound = false;
  let anyDuplex = false;
  const perFile: FileQuote[] = [];

  for (const file of files) {
    if (file.status !== "ready") continue;

    const selected = parsePageSelection(file.pageSelection, file.pages);
    const copies = Math.max(1, file.copies);

    // If only 1 page is being printed, duplex (front & back) is physically impossible
    // and pricing must not allow the discounted duplex rate. Force effective sides to "single".
    const effectiveSides: Sides = selected.length <= 1 ? "single" : file.sides;

    const monoRate = monoPageRate(effectiveSides, night);
    const lightRate = effectiveSides === "duplex" ? pricing.duplexColor : pricing.colorLight;
    const heavyRate = effectiveSides === "duplex" ? pricing.duplexColor : pricing.colorHeavy;

    let fileBw = 0;
    let fileLight = 0;
    let fileHeavy = 0;
    for (const pageNumber of selected) {
      const coverage = file.inkCoverage?.[pageNumber - 1] ?? 0;
      if (file.colorMode === "keep") {
        if (coverage >= 0.5) fileHeavy += 1;
        else fileLight += 1;
      } else {
        fileBw += 1;
      }
    }

    const bwTotal = fileBw * copies;
    const lightTotal = fileLight * copies;
    const heavyTotal = fileHeavy * copies;
    const printedPages = selected.length * copies;
    const sheets = effectiveSides === "duplex" ? Math.ceil(printedPages / 2) : printedPages;
    const filePrintCost = bwTotal * monoRate + lightTotal * lightRate + heavyTotal * heavyRate;
    const fileBindingCost = file.bound ? copies * pricing.binding : 0;

    blackAndWhitePages += bwTotal;
    lightColorPages += lightTotal;
    heavyColorPages += heavyTotal;
    copyPages += printedPages;
    physicalSheets += sheets;
    printCost += filePrintCost;
    finishingCost += fileBindingCost;
    if (file.stapled) anyStapled = true;
    if (file.bound) anyBound = true;
    if (effectiveSides === "duplex") anyDuplex = true;

    perFile.push({
      id: file.id,
      selectedCount: selected.length,
      copies,
      printedPages,
      bwPages: bwTotal,
      lightColorPages: lightTotal,
      heavyColorPages: heavyTotal,
      sheets,
      printCost: filePrintCost,
      bindingCost: fileBindingCost,
      totalCost: filePrintCost + fileBindingCost,
      sides: effectiveSides,
      stapled: file.stapled,
      bound: file.bound,
    });
  }

  return {
    blackAndWhitePages,
    lightColorPages,
    heavyColorPages,
    copyPages,
    physicalSheets,
    printCost,
    finishingCost,
    total: printCost + finishingCost,
    anyStapled,
    anyBound,
    anyDuplex,
    night,
    perFile,
  };
}

export function formatNaira(amount: number) {
  return `₦${Number(amount).toLocaleString("en-NG")}`;
}
