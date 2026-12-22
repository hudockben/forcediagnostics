// The Sticker & Plate log tab: what an entry holds and how what's typed is
// checked. Each entry is a sticker or a plate the shop hands out, with its
// number and the customer it went to: a plate is Class 1 or Class 2
// (plateClass), a sticker has no class (null). No server imports, so the
// form checks a number the way the server does.

export const PLATE_CLASSES = [1, 2] as const;
export type PlateClass = (typeof PLATE_CLASSES)[number];

// What an entry is, as the form, the filter and the CSV name it.
export const ENTRY_KINDS = ["sticker", "1", "2"] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];
export const ENTRY_KIND_LABELS: Record<EntryKind, string> = { sticker: "Sticker", 1: "Class 1 plate", 2: "Class 2 plate" };
export const ENTRY_KIND_PLURALS: Record<EntryKind, string> = { sticker: "Stickers", 1: "Class 1 plates", 2: "Class 2 plates" };

export const kindOf = (plateClass: PlateClass | null): EntryKind => (plateClass === null ? "sticker" : plateClass === 1 ? "1" : "2");
export const classOf = (kind: EntryKind): PlateClass | null => (kind === "sticker" ? null : kind === "1" ? 1 : 2);
// "Sticker", "Class 1 plate" or "Class 2 plate"; in a sentence, "sticker"
// or "Class 1 plate".
export const entryLabel = (plateClass: PlateClass | null) => ENTRY_KIND_LABELS[kindOf(plateClass)];
export const entryWords = (plateClass: PlateClass | null) => (plateClass === null ? "sticker" : `Class ${plateClass} plate`);

export const MAX_STICKER_LENGTH = 40;
export const STICKER_LOG_PAGE_SIZE = 25;

export const isPlateClass = (value: unknown): value is PlateClass => PLATE_CLASSES.includes(Number(value) as PlateClass) && String(value).trim() !== "";

// " #a 12-345 " -> "A 12-345": upper-cased, spaces evened out, without a
// "#" or "No." in front, so the same number typed two ways is one.
export function normalizeSticker(text: unknown) {
  return String(typeof text === "string" ? text : "")
    .replace(/\u0000/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:#|no\.?\s*)\s*/i, "")
    .toUpperCase();
}

export type StickerEntryFields = { stickerNumber: string; plateClass: PlateClass | null };

// What the form sends, checked: a number, and what it is ("sticker", or
// 1 or 2 for a plate's class; an import sends null for a sticker).
export function checkStickerEntry(input: { stickerNumber: unknown; plateClass: unknown }): { entry: StickerEntryFields } | { error: string } {
  const stickerNumber = normalizeSticker(input.stickerNumber);
  if (!stickerNumber) return { error: "Enter the sticker or plate number." };
  if (stickerNumber.length > MAX_STICKER_LENGTH) return { error: "That number is too long." };
  if (!/^[A-Z0-9][A-Z0-9 ./-]*$/.test(stickerNumber)) {
    return { error: "A sticker or plate number is letters and digits (dashes, dots and slashes are fine)." };
  }
  if (input.plateClass === null || input.plateClass === "sticker") return { entry: { stickerNumber, plateClass: null } };
  if (!isPlateClass(input.plateClass)) return { error: "Pick what it is: a sticker, or a Class 1 or Class 2 plate." };
  return { entry: { stickerNumber, plateClass: Number(input.plateClass) as PlateClass } };
}

// ?type= from the address: stickers, Class 1 or Class 2 plates, or
// everything.
export const parseKindFilter = (value: unknown): EntryKind | null =>
  typeof value === "string" && (ENTRY_KINDS as readonly string[]).includes(value) ? (value as EntryKind) : null;

// --- With a NUSR sale -----------------------------------------------------------

// The sticker and the plate handed out with a unit sold (often both),
// typed on the NUSR's sale form (its Unit section): a sticker's number, and
// a plate's number and class. Each goes on this log for the sale's
// customer, tied to the sale (logSale in src/lib/nusr.ts).
export const SALE_STICKER_LABELS = { stickerNumber: "Sticker #", plateNumber: "Plate #", plateClass: "Class" } as const;
export type SaleStickerKey = keyof typeof SALE_STICKER_LABELS;
export const SALE_STICKER_KEYS = Object.keys(SALE_STICKER_LABELS) as SaleStickerKey[];

// The NUSR's Download Excel has a sale's stickers and plates in columns of
// their own, after the app's, as the sale form has them: the stickers'
// numbers, the plates', and each plate's class, in the plates' order
// (src/lib/nusr-export.ts). Its import leaves them be
// (src/lib/nusr-import-rules.ts), as they're kept on this log, and the two
// a download had before (the numbers, and what each was) too.
export const NUSR_STICKER_HEADINGS = { stickers: "Sticker #", plates: "Plate #", plateClasses: "Plate Class" } as const;
export const EARLIER_NUSR_STICKER_HEADINGS = ["Sticker / Plate #", "Sticker / Plate Type"] as const;
// A plate's class as the download writes it, and the sale form's Class
// pick reads: "Class 1".
export const plateClassLabel = (plateClass: PlateClass) => `Class ${plateClass}`;

export const PICK_PLATE_CLASS = "Pick the plate's class: Class 1 or Class 2.";
// A sticker or plate is logged for a customer on file.
export const STICKER_NEEDS_CUSTOMER = "A sticker or plate is logged for a customer on file: pick them, or tick Add them to Customers.";

// The box a sticker or plate typed with a sale was typed in.
export const saleStickerBox = (entry: StickerEntryFields): SaleStickerKey => (entry.plateClass === null ? "stickerNumber" : "plateNumber");

// The sale form's sticker and plate boxes, checked: the sticker first,
// then the plate. A box with no number is none (a plate's class alone is
// kept for the next sale and logs nothing). The two can't share a number,
// as no two entries on the log do.
export function checkSaleStickers(
  input: Partial<Record<SaleStickerKey | "stickerKind", unknown>> | null | undefined,
): { stickers: StickerEntryFields[] } | { error: string; field: SaleStickerKey } {
  let typed = input ?? {};
  // A form opened before the two were apart sends one number and what it
  // is ("1" or "2" for a plate's class).
  if (typed.plateNumber === undefined && (typed.stickerKind === "1" || typed.stickerKind === "2")) {
    typed = { plateNumber: typed.stickerNumber, plateClass: typed.stickerKind };
  }
  const numbers: Partial<Record<"stickerNumber" | "plateNumber", string>> = {};
  for (const [field, what] of [
    ["stickerNumber", "sticker"],
    ["plateNumber", "plate"],
  ] as const) {
    if (!normalizeSticker(typed[field])) continue;
    const number = checkStickerEntry({ stickerNumber: typed[field], plateClass: null });
    if ("error" in number) {
      const error = number.error === "That number is too long." ? `That ${what} number is too long.` : number.error.replace("sticker or plate", what);
      return { error, field };
    }
    numbers[field] = number.entry.stickerNumber;
  }
  const { stickerNumber, plateNumber } = numbers;
  if (stickerNumber && stickerNumber === plateNumber) {
    return { error: `${stickerNumber} is in both boxes: the sticker and the plate each have a number of their own.`, field: "plateNumber" };
  }
  if (plateNumber && !isPlateClass(typed.plateClass)) return { error: PICK_PLATE_CLASS, field: "plateClass" };
  return {
    stickers: [
      ...(stickerNumber ? [{ stickerNumber, plateClass: null }] : []),
      ...(plateNumber ? [{ stickerNumber: plateNumber, plateClass: Number(typed.plateClass) as PlateClass }] : []),
    ],
  };
}

// What a sale's save logged, in its "Logged." message: "Sticker 90W15 and
// Class 1 plate 7BP35 are on the Sticker & Plate log, the plate from stock."
export function saleStickersLogged(logged: (StickerEntryFields & { fromStock: boolean })[]) {
  if (logged.length === 0) return "";
  const names = logged.map((entry, index) => `${index === 0 ? entryLabel(entry.plateClass) : entryWords(entry.plateClass)} ${entry.stickerNumber}`);
  const stock = logged.filter((entry) => entry.fromStock);
  const from =
    stock.length === 0
      ? ""
      : logged.length === 1
        ? ", from stock"
        : stock.length === logged.length
          ? ", both from stock"
          : `, the ${stock[0].plateClass === null ? "sticker" : "plate"} from stock`;
  return `${names.join(" and ")} ${logged.length === 1 ? "is" : "are"} on the Sticker & Plate log${from}.`;
}

export type StickerLogRow = {
  stickerNumber: string;
  // Null for one on hand (not handed out yet): a blank Customer Name, as
  // the shop's sheet keeps them, so it comes back in on hand.
  customerName: string | null;
  plateClass: PlateClass | null;
  createdAt: Date;
  createdBy: string | null;
};

// The shop's own time zone, for the day an entry was logged.
const SHOP_TIME_ZONE = "America/New_York";

// The day an entry was logged, as the shop writes it ("12/19/2026"), in a
// time zone: for the CSV and the printout alike.
export const loggedDay = (timeZone = SHOP_TIME_ZONE) => {
  const day = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "numeric", day: "numeric" });
  return (date: Date) => day.format(date);
};

// The log as CSV, for a spreadsheet or a report: one row per sticker or
// plate, the date as the shop writes it. It starts with a byte order mark
// so Excel reads it as UTF-8, and comes back in through the import.
export function stickerLogCsv(rows: StickerLogRow[], timeZone = SHOP_TIME_ZONE): string {
  // A cell starting with = + - or @ is a formula to Excel: an apostrophe in
  // front keeps it text.
  const field = (value: string) => {
    const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const day = loggedDay(timeZone);
  const lines = [
    "Sticker / Plate #,Customer Name,Type,Logged,Logged by",
    ...rows.map((row) => [row.stickerNumber, row.customerName ?? "", entryLabel(row.plateClass), day(row.createdAt), row.createdBy ?? ""].map(field).join(",")),
  ];
  return `﻿${lines.join("\r\n")}\r\n`;
}

// The log on paper (Print or PDF on the log, /sticker-plate-log/print):
// what its search and filters find, the oldest first as the CSV has them,
// each sticker or plate a row with its number first, then whose it is,
// what it is, the day it was logged and by whom. On hand, there's no
// customer, and the day is when it came into stock. Headed by what's
// filtered and how many of each kind it lists.
export type StickerLogFilters = { query: string; kind: EntryKind | null; onHand: boolean };
export type StickerLogPrintout = { title: string; counts: string; headings: string[]; rows: string[][] };

export function stickerLogPrintout(rows: readonly StickerLogRow[], filters: StickerLogFilters, timeZone = SHOP_TIME_ZONE): StickerLogPrintout {
  const day = loggedDay(timeZone);
  const each = ENTRY_KINDS.flatMap((kind) => {
    const count = rows.filter((row) => kindOf(row.plateClass) === kind).length;
    return count ? [stockWords(kind, count)] : [];
  });
  return {
    title: ["Sticker & Plate log", filters.onHand ? "On hand" : "Handed out", filters.kind && ENTRY_KIND_PLURALS[filters.kind], filters.query && `“${filters.query}”`]
      .filter(Boolean)
      .join(" · "),
    counts: rows.length === 0 ? "None" : [`${rows.length.toLocaleString("en-US")} ${rows.length === 1 ? "entry" : "entries"}`, ...(filters.kind ? [] : each)].join(" · "),
    headings: filters.onHand ? ["Sticker / Plate #", "Type", "Added", "Added by"] : ["Sticker / Plate #", "Customer Name", "Type", "Logged", "Logged by"],
    rows: rows.map((row) =>
      filters.onHand
        ? [row.stickerNumber, entryLabel(row.plateClass), day(row.createdAt), row.createdBy ?? ""]
        : [row.stickerNumber, row.customerName ?? "", entryLabel(row.plateClass), day(row.createdAt), row.createdBy ?? ""],
    ),
  };
}

// --- Stock on hand ------------------------------------------------------------

// A sticker or plate on hand is one in the log with no customer yet: a
// number the shop has, as its sheet lists them with the Customer Name
// blank. Logging it for a customer hands it out. A kind the shop has kept
// in stock (any of its numbers ever on hand) warns below LOW_STOCK_BELOW
// on hand; a kind it never has, never does.
export const LOW_STOCK_BELOW = 10;

// The log's ?status=: the stickers and plates handed out (the default), or
// the ones on hand.
export const parseOnHandFilter = (value: unknown) => value === "on-hand";

export type StockLevel = {
  kind: EntryKind;
  onHand: number;
  // The next to hand out: the first of them added (the sheet's order).
  next: string | null;
};

export const isLowStock = (level: Pick<StockLevel, "onHand">) => level.onHand < LOW_STOCK_BELOW;

// The next to hand out of each kind on hand, for a form to offer.
export const nextOfEachKind = (levels: StockLevel[]): Partial<Record<EntryKind, string>> =>
  Object.fromEntries(levels.flatMap((level) => (level.next ? [[level.kind, level.next]] : [])));

// "1 sticker", "7 stickers", "1 Class 1 plate", "0 Class 2 plates".
export const stockWords = (kind: EntryKind, count: number) =>
  `${count.toLocaleString("en-US")} ${entryWords(classOf(kind))}${count === 1 ? "" : "s"}`;

const listWords = (items: string[]) =>
  items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;

// What's getting low, in the log's order (stickers, then each class of
// plates); empty when nothing kept in stock is.
export const lowStock = (levels: StockLevel[]) =>
  ENTRY_KINDS.flatMap((kind) => levels.filter((level) => level.kind === kind && isLowStock(level)));

// "Getting low: 7 stickers and 0 Class 2 plates left." for the log, the
// tab's badge and a screen reader; null when nothing kept in stock is low.
export function lowStockMessage(levels: StockLevel[]): string | null {
  const low = lowStock(levels);
  if (low.length === 0) return null;
  return `Getting low: ${listWords(low.map((level) => stockWords(level.kind, level.onHand)))} left.`;
}

// Adding a delivery to stock: one number, or a run of them from the first
// to the last ("T280400" to "T280449"), counting up the digits at the end
// and keeping everything before them, and the first's leading zeros.
export const MAX_STOCK_ADD = 500;

export function stockRange(fromText: unknown, toText: unknown): { numbers: string[] } | { error: string } {
  const from = normalizeSticker(fromText);
  const to = normalizeSticker(toText);
  if (!from) return { error: "Enter the first number." };
  for (const number of to ? [from, to] : [from]) {
    const checked = checkStickerEntry({ stickerNumber: number, plateClass: null });
    if ("error" in checked) return { error: `${number}: ${checked.error}` };
  }
  if (!to || to === from) return { numbers: [from] };
  const [, fromPrefix, fromDigits] = /^(.*?)(\d+)$/.exec(from) ?? [];
  const [, toPrefix, toDigits] = /^(.*?)(\d+)$/.exec(to) ?? [];
  if (fromDigits === undefined || toDigits === undefined) return { error: "A run of numbers ends in digits, to count up: T280400 to T280449." };
  if (fromPrefix !== toPrefix) return { error: `${from} and ${to} don't start the same, so they aren't one run.` };
  const [first, last] = [Number(fromDigits), Number(toDigits)];
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last)) return { error: "Those numbers are too long to count up." };
  if (last < first) return { error: `${to} comes before ${from}.` };
  if (last - first + 1 > MAX_STOCK_ADD) return { error: `That's ${(last - first + 1).toLocaleString("en-US")} numbers; add up to ${MAX_STOCK_ADD} at a time.` };
  const numbers: string[] = [];
  for (let at = first; at <= last; at++) numbers.push(`${fromPrefix}${String(at).padStart(fromDigits.length, "0")}`);
  const tooLong = numbers.find((number) => number.length > MAX_STICKER_LENGTH);
  if (tooLong) return { error: `${tooLong}: That number is too long.` };
  return { numbers };
}
