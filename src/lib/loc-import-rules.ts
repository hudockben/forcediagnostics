// Importing units onto the LOC tab, in the browser: the shop's LOC
// spreadsheet as it keeps it (or the LOC tab's own Download Excel), the
// lender's list of what's on the line, or rows pasted from either. The
// headings row is found among the first ten and each column matched to a
// field by its heading (changeable on the page). The sheet's sections are
// read as the sheet marks them: a "WE OWN" row puts the units under it
// with the ones we own, and "we owe on LOC" (on a row of its own or beside
// a unit, "here down we owe on LOC") puts that unit and the ones under it
// on the LOC; units above any mark go where the page says. Its totals and
// the lines about them ("this amt MUST always balance with", "Grand
// Total", "L/S account # 32400") aren't units, but its totals are checked
// against its units. A unit the LOC tab has already (sameLocUnit: by its
// stock #, zeros or not, its VIN, or the stock # its VIN gives) is left as
// it is, and one the tab has sold and paid off isn't brought back, so the
// same file, or the lender's next list, adds only what's new. Before
// anything's sent, the sheet is balanced with the tab (balanceWithLoc),
// and what would make the tab match it is planned (locMatchPlan). No
// server imports, so the browser plans an import the way the server
// checks it.

import { headingKey, parseImportDate } from "@/lib/customer-import-rules";
import {
  MAX_LOC_YEAR,
  MIN_LOC_YEAR,
  checkLocUnit,
  cleanStockNumber,
  floorDateLooksOff,
  LOC_SECTION_LABELS,
  LOC_SECTIONS,
  locUnitLabel,
  sectionOf,
  splitModelYear,
  stockFromVin,
  type LocSection,
  type LocUnitFields,
  type LocValueKey,
  type Tally,
} from "@/lib/loc-rules";
import { MAX_AMOUNT_CENTS, cleanVin, formatDay, formatMoney, guessCategory, line, parseIsoDate, parseMoney, type Cents } from "@/lib/nusr-rules";

export const LOC_IMPORT_FIELDS = ["model", "stockNumber", "freeFloorEnds", "cost", "vin", "unitYear", "category", "condition", "receivedOn", "notes"] as const;
export type LocImportField = (typeof LOC_IMPORT_FIELDS)[number];

export const LOC_IMPORT_LABELS: Record<LocImportField, string> = {
  model: "Model",
  stockNumber: "Stock #",
  freeFloorEnds: "Free Floor Ends",
  cost: "Cost",
  vin: "VIN",
  unitYear: "Year",
  category: "Category",
  condition: "New/Used",
  receivedOn: "Date in",
  notes: "Notes",
};

// The headings each field goes by on the shop's sheet, the tab's download
// and lenders' lists of floored units, best first.
const HEADINGS: Record<LocImportField, string[]> = {
  model: ["model", "unit", "modeldescription", "unitdescription", "description", "vehicle", "modelname", "unitmodel"],
  stockNumber: ["stocknumber", "stock", "stockno", "stk", "stknumber", "stkno", "stockid"],
  freeFloorEnds: [
    "freefloorends", "freefloorend", "freefloor", "freefloorexpires", "freefloorexpiration", "freefloorenddate", "freefloordate",
    "freeflooring", "freeflooringends", "freeflooringexpires", "interestbegins", "intereststarts", "interestdate", "intereststartdate",
  ],
  cost: [
    "cost", "dealercost", "unitcost", "invoice", "invoicecost", "invoiceamount", "invoiceprice", "amount", "flooredamount",
    "amountfloored", "principal", "principalbalance", "balance", "currentbalance", "amountowed", "owed",
  ],
  vin: ["vin", "vinnumber", "serial", "serialnumber", "vinserial", "serialvin"],
  unitYear: ["year", "modelyear", "yr", "unityear"],
  category: ["category", "unittype", "vehicletype", "type", "class"],
  condition: ["newused", "nu", "neworused", "condition"],
  receivedOn: [
    "datein", "received", "receiveddate", "datereceived", "receivedon", "instock", "instockdate", "arrived", "arrivaldate",
    "shipdate", "shippeddate", "invoicedate", "flooreddate", "floordate", "floorplandate",
  ],
  notes: ["notes", "note", "comments", "comment", "memo", "remarks"],
};

const fieldFor = new Map<string, { field: LocImportField; rank: number }>();
for (const field of LOC_IMPORT_FIELDS) {
  HEADINGS[field].forEach((heading, rank) => {
    if (!fieldFor.has(heading)) fieldFor.set(heading, { field, rank });
  });
}

// Which field each column is, by its heading: each field from one column,
// its best heading winning (" Stock #" is the Stock #, as the sheet heads
// it with a space).
export function locColumns(headings: string[]): (LocImportField | null)[] {
  const best = new Map<LocImportField, { column: number; rank: number }>();
  headings.forEach((heading, column) => {
    const found = fieldFor.get(headingKey(heading ?? ""));
    if (!found) return;
    const taken = best.get(found.field);
    if (!taken || found.rank < taken.rank) best.set(found.field, { column, rank: found.rank });
  });
  const mapping: (LocImportField | null)[] = headings.map(() => null);
  for (const [field, { column }] of best) mapping[column] = field;
  return mapping;
}

// The headings row: the one among the first ten naming the most fields
// (two at least), or -1.
export function findLocHeader(rows: string[][]): number {
  let best = -1;
  let bestCount = 1;
  for (let index = 0; index < rows.length && index < 10; index++) {
    const count = locColumns(rows[index]).filter(Boolean).length;
    if (count > bestCount) [best, bestCount] = [index, count];
  }
  return best;
}

// The sheet's marks for its sections, and its lines about its totals. The
// units we own are under a "WE OWN" of their own.
const WE_OWN = /^\W*(?:units\s+)?we\s+own\b/i;
const ON_LOC = /\bowe\b.*\bloc\b|\bon\s+(?:the\s+)?loc\b/i;
const TOTAL_LINE = /\btotal\b|\bbalance\s+with\b|^>{2,}$|\bgrand\b/i;
const isMark = (text: string) => WE_OWN.test(text) || ON_LOC.test(text);

// A date as a sheet or a lender's list has it ("1/7/2026", "2026-01-07",
// "07-Jan-26"), or as Excel stores it when its format's been lost (46029).
export function parseLocDate(text: string): string | null {
  const typed = line(text);
  if (!typed) return null;
  const found = parseImportDate(typed);
  if (found) return found;
  if (/^\d{5}(?:\.\d+)?$/.test(typed)) {
    const serial = Math.floor(Number(typed));
    // 1/1/2000 to 12/31/2099, counted from Excel's day 0, 12/30/1899.
    if (serial >= 36_526 && serial <= 73_050) return new Date(Date.UTC(1899, 11, 30) + serial * 86_400_000).toISOString().slice(0, 10);
  }
  return null;
}

// New or Used as a sheet writes it: N, U, a trade.
function readCondition(text: string): "new" | "used" | null {
  const key = headingKey(text);
  if (key === "" || key === "n" || key === "new") return "new";
  if (["u", "used", "t", "trade", "tradein", "traded", "preowned"].includes(key)) return "used";
  return null;
}

export type LocImportRow = LocUnitFields & { row: number };
// skipped: the row's unit isn't imported (otherwise the note is about a
// value the row's unit was imported without, or changed).
export type LocImportNote = { row: number; message: string; skipped: boolean };
export type LocImportPlan = {
  units: LocImportRow[];
  notes: LocImportNote[];
  // Rows with a unit on them, imported or not.
  rowsRead: number;
  sections: Record<LocSection, Tally>;
};

export const MAX_LOC_IMPORT_ROWS = 5_000;
export const MAX_LOC_IMPORT_BATCH = 500;

// What importing the rows would do. section is where units go before the
// sheet marks a section (all of them when it marks none: a lender's list
// is all on the LOC).
export function planLocImport(rows: string[][], headerRow: number, mapping: (LocImportField | null)[], { section: first }: { section: LocSection }): LocImportPlan {
  const columns = new Map<LocImportField, number>();
  mapping.forEach((field, column) => {
    if (field && !columns.has(field)) columns.set(field, column);
  });
  // Where a total's words sit: the unit's own columns (a note can say
  // anything).
  const unitColumns = new Set(["model", "stockNumber", "freeFloorEnds", "cost", "vin", "unitYear"].map((field) => columns.get(field as LocImportField) ?? -1));
  // A stock # Excel stored as a number loses its leading zero: when the
  // sheet's six-digit stock #s start with one, a shorter number gets it back.
  const stockColumn = columns.get("stockNumber");
  const zeroLed = stockColumn !== undefined && rows.slice(headerRow + 1).some((cells) => /^0\d{5}$/.test(line(cells[stockColumn])));

  const units: LocImportRow[] = [];
  const notes: LocImportNote[] = [];
  const earlier = locUnitIndex<LocImportRow>();
  const sections: Record<LocSection, Tally> = { owned: { units: 0, cost: 0 }, loc: { units: 0, cost: 0 } };
  // The sheet's own totals: each section's (the first amount under its
  // units, with words or without) and the Grand Total, checked against its
  // units below.
  const stated: Partial<Record<LocSection | "grand", { row: number; cents: Cents }>> = {};
  let section = first;
  let rowsRead = 0;
  for (let index = headerRow + 1; index < rows.length; index++) {
    const cells = rows[index].map((cell) => line(cell));
    if (!cells.some(Boolean)) continue;
    const row = index + 1;
    // A section's mark, on a row of its own or beside its first unit.
    if (cells.some((cell) => WE_OWN.test(cell))) section = "owned";
    else if (cells.some((cell) => ON_LOC.test(cell))) section = "loc";
    const get = (field: LocImportField) => {
      const value = cells[columns.get(field) ?? -1] ?? "";
      return isMark(value) ? "" : value;
    };
    const modelText = get("model");
    const stockText = get("stockNumber");
    const costText = get("cost");
    const vinText = get("vin");
    const floorText = get("freeFloorEnds");
    // A unit has a model or a stock #, and something more than words: a
    // total, a spacer, a sum under a column or a line about the account
    // isn't one.
    if (cells.some((cell, column) => unitColumns.has(column) && TOTAL_LINE.test(cell)) || (!modelText && !stockText && !vinText)) {
      const amount = parseMoney(costText);
      if ("cents" in amount && amount.cents !== null) {
        const which = cells.some((cell) => /\bgrand\b/i.test(cell)) ? "grand" : section;
        if (!stated[which] && (which === "grand" || sections[which].units > 0)) stated[which] = { row, cents: amount.cents };
      }
      continue;
    }
    if (!stockText && !costText && !vinText && !floorText) continue;
    rowsRead++;
    if (rowsRead > MAX_LOC_IMPORT_ROWS) {
      notes.push({ row, message: `Only the first ${MAX_LOC_IMPORT_ROWS.toLocaleString("en-US")} units are imported; split the file to import the rest.`, skipped: true });
      break;
    }
    const note = (message: string, skipped = false) => notes.push({ row, message, skipped });

    // The model year: its own column, or in front of the model.
    const split = splitModelYear(modelText);
    const yearText = get("unitYear");
    let unitYear = split.unitYear;
    let model = split.model;
    if (yearText) {
      const year = /^\d{4}$/.test(yearText) && Number(yearText) >= MIN_LOC_YEAR && Number(yearText) <= MAX_LOC_YEAR ? Number(yearText) : null;
      if (year === null) {
        note(`Year “${yearText}” isn't a model year: ${split.unitYear === null ? "left blank" : `${split.unitYear}, from the model, instead`}.`);
      } else {
        // Two years that differ: the Year column's, and the model as written.
        if (split.unitYear !== null && split.unitYear !== year) model = modelText;
        unitYear = year;
      }
    }

    let stockNumber: string | null = null;
    const stock = cleanStockNumber(stockText);
    if ("error" in stock) note(`Stock # “${stockText}” isn't one: imported without it.`);
    else stockNumber = stock.stockNumber;
    if (stockNumber && zeroLed && /^\d{1,5}$/.test(stockNumber)) {
      const padded = stockNumber.padStart(6, "0");
      note(`Stock # ${stockNumber} read as ${padded}: Excel drops the leading zero from a number, and the sheet's other stock #s keep theirs.`);
      stockNumber = padded;
    }

    let vin: string | null = null;
    const cleaned = cleanVin(vinText);
    if ("error" in cleaned) note(`VIN “${vinText}”: ${cleaned.error} Imported without it.`);
    else vin = cleaned.vin;

    const cost = parseMoney(costText);
    if (!costText || ("cents" in cost && cost.cents === null)) {
      note("No cost: row left out.", true);
      continue;
    }
    if ("error" in cost) {
      note(`Cost “${costText}” ${cost.error}: row left out.`, true);
      continue;
    }

    const dates: Record<"freeFloorEnds" | "receivedOn", string | null> = { freeFloorEnds: null, receivedOn: null };
    for (const field of ["freeFloorEnds", "receivedOn"] as const) {
      const text = get(field);
      if (!text) continue;
      dates[field] = parseLocDate(text);
      if (!dates[field]) note(`${LOC_IMPORT_LABELS[field]} “${text}” isn't a date: left blank.`);
    }

    const conditionText = get("condition");
    let condition = readCondition(conditionText);
    if (!condition) {
      note(`New/Used “${conditionText}” isn't either: imported as new.`);
      condition = "new";
    }

    const checked = checkLocUnit({
      model,
      unitYear: unitYear === null ? "" : String(unitYear),
      stockNumber: stockNumber ?? "",
      vin: vin ?? "",
      category: get("category") || guessCategory(model) || "",
      condition,
      cost: costText,
      ...dates,
      section,
      notes: get("notes"),
    });
    if ("error" in checked) {
      note(`${checked.error.replace(/\.$/, "")}: row left out.`, true);
      continue;
    }
    const unit = checked.unit;
    // The same unit on an earlier row: by its stock # (zeros or not), its
    // VIN, or the stock # a VIN gives. Two units with neither can be alike.
    const [twin] = earlier.same(unit);
    if (twin) {
      note(`${twinWords(unit, twin)}: this row is left out.`, true);
      continue;
    }
    if (floorDateLooksOff(unit.unitYear, unit.freeFloorEnds)) {
      note(`Free floor ends ${formatDay(unit.freeFloorEnds)}, before a ${unit.unitYear} could have come in: check the year.`);
    }
    const imported = { ...unit, row };
    earlier.add(imported);
    units.push(imported);
    sections[section].units++;
    sections[section].cost += unit.cost;
  }
  // A total of the sheet's that isn't what its units come to: a SUM that
  // stops short of the rows (the shop's WE OWN total did), or a unit left
  // out above.
  const checkTotal = (total: { row: number; cents: Cents } | undefined, what: string, tally: Tally) => {
    if (!total || total.cents === tally.cost) return;
    const gap = tally.cost - total.cents;
    notes.push({
      row: total.row,
      message: `The sheet's ${what} is ${formatMoney(total.cents)}, but its ${plural(tally.units, "unit", "units")} come to ${formatMoney(tally.cost)} (${formatMoney(Math.abs(gap))} ${gap > 0 ? "more" : "less"}): check what its SUM adds up.`,
      skipped: false,
    });
  };
  for (const each of LOC_SECTIONS) checkTotal(stated[each], `${LOC_SECTION_LABELS[each]} total`, sections[each]);
  checkTotal(stated.grand, "Grand Total", { units: sections.owned.units + sections.loc.units, cost: sections.owned.cost + sections.loc.cost });
  return { units, notes, rowsRead, sections };
}

const plural = (count: number, one: string, many: string) => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;

// Why a row is the unit on an earlier one, for its note.
function twinWords(unit: LocUnitFields, twin: LocImportRow): string {
  const vin = wholeVin(unit);
  if (vin && vin === wholeVin(twin)) return `VIN ${vin} is on row ${twin.row} too`;
  if (unit.stockNumber && twin.stockNumber) return `Stock # ${unit.stockNumber} is on row ${twin.row} too${twin.stockNumber === unit.stockNumber ? "" : ` (as ${twin.stockNumber})`}`;
  if (unit.stockNumber) return `Stock # ${unit.stockNumber} is the one row ${twin.row}'s VIN gives`;
  return `This row's VIN gives stock # ${stockOf(unit)}, which is on row ${twin.row}`;
}

// A unit of an import as the server checks it, from what the browser
// sent: the fields a unit has, as a form would send them.
export function importedUnitInput(entry: unknown): Partial<Record<LocValueKey, unknown>> {
  const unit = (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>;
  const text = (value: unknown) => (typeof value === "string" ? value : typeof value === "number" && Number.isFinite(value) ? String(value) : "");
  return {
    model: text(unit.model),
    unitYear: text(unit.unitYear),
    stockNumber: text(unit.stockNumber),
    vin: text(unit.vin),
    category: text(unit.category),
    condition: text(unit.condition),
    cost: Number.isSafeInteger(unit.cost) ? (Number(unit.cost) / 100).toFixed(2) : "",
    freeFloorEnds: text(unit.freeFloorEnds),
    receivedOn: text(unit.receivedOn),
    section: unit.onLoc === true ? "loc" : unit.onLoc === false ? "owned" : "",
    notes: text(unit.notes),
  };
}

// What the server did with each unit of an import batch: added, on the
// list already (sameLocUnit), sold already (and paid off: not brought
// back), or left out as it isn't a unit.
export type LocImportOutcome = { row: number; result: "added" | "already" | "sold" | "failed"; error: string | null };

// What a unit is, for the preview and the report: "2026 RZR 900 · 168072".
export const importedLabel = (unit: LocImportRow) => [locUnitLabel(unit), unit.stockNumber].filter(Boolean).join(" · ");

// --- The same unit -------------------------------------------------------------------

// A stock # as two are compared: without case, and one of digits without
// its leading zeros (Excel drops them, so 97695 is 097695).
export const stockMatchKey = (stockNumber: string) => (/^\d+$/.test(stockNumber) ? stockNumber.replace(/^0+/, "") : stockNumber.toLowerCase());

type UnitIds = Pick<LocUnitFields, "stockNumber" | "vin">;
const wholeVin = (unit: UnitIds) => (unit.vin?.length === 17 ? unit.vin : null);
// The stock # a unit goes by: its own, or the one its whole VIN gives.
const stockOf = (unit: UnitIds) => unit.stockNumber ?? stockFromVin(unit.vin);

// Whether two units are one: the same whole VIN; both with a stock #, the
// same one (zeros or not: two units on the list never share one); or, one
// without a stock #, the stock # its VIN gives, unless both have whole VINs
// that differ. As the Unit List finds a unit on the LOC (isLocUnitOf).
export function sameLocUnit(a: UnitIds, b: UnitIds): boolean {
  const [aVin, bVin] = [wholeVin(a), wholeVin(b)];
  if (aVin && aVin === bVin) return true;
  if (a.stockNumber && b.stockNumber) return stockMatchKey(a.stockNumber) === stockMatchKey(b.stockNumber);
  if (aVin && bVin) return false;
  const [aStock, bStock] = [stockOf(a), stockOf(b)];
  return aStock !== null && bStock !== null && stockMatchKey(aStock) === stockMatchKey(bStock);
}

// What a unit can be found by: the stock # it goes by and its whole VIN.
// One with neither is known by what the sheet says of it instead.
const findKeys = (unit: UnitIds): string[] => {
  const stock = stockOf(unit);
  const vin = wholeVin(unit);
  return [...(stock ? [`s:${stockMatchKey(stock)}`] : []), ...(vin ? [`v:${vin}`] : [])];
};
type Known = UnitIds & Pick<LocUnitFields, "unitYear" | "model" | "cost" | "freeFloorEnds">;
const looksKey = (unit: Known) => JSON.stringify([unit.unitYear, unit.model.toLowerCase(), unit.cost, unit.freeFloorEnds, unit.vin]);

// Units to find others among: `same` gives the ones a unit is (sameLocUnit),
// `alike` the ones with no stock # or whole VIN that look as it does (the
// same year, model, cost, free floor and serial, if any).
export function locUnitIndex<T extends Known>(units: Iterable<T> = []) {
  const byKey = new Map<string, T[]>();
  const byLooks = new Map<string, T[]>();
  const put = (into: Map<string, T[]>, key: string, unit: T) => {
    const list = into.get(key);
    if (list) list.push(unit);
    else into.set(key, [unit]);
  };
  const add = (unit: T) => {
    const keys = findKeys(unit);
    if (keys.length === 0) put(byLooks, looksKey(unit), unit);
    for (const key of keys) put(byKey, key, unit);
  };
  for (const unit of units) add(unit);
  return {
    add,
    same: (unit: Known): T[] => [...new Set(findKeys(unit).flatMap((key) => byKey.get(key) ?? []))].filter((other) => sameLocUnit(unit, other)),
    alike: (unit: Known): T[] => (findKeys(unit).length > 0 ? [] : (byLooks.get(looksKey(unit)) ?? [])),
  };
}
export type LocUnitIndex<T extends Known> = ReturnType<typeof locUnitIndex<T>>;

// --- Against the LOC tab ---------------------------------------------------------------

// A unit the LOC tab has: on the list, or sold and paid off (gone); with
// the NUSR sale it was traded in on, if it was.
export type LocTabUnit = Pick<LocUnitFields, "stockNumber" | "vin" | "unitYear" | "model" | "cost" | "freeFloorEnds" | "onLoc" | "soldOn" | "paidOffOn"> & {
  id: string;
  tradeSaleId?: string | null;
};

// On the list: in stock, or sold and still owed on the LOC.
export const onTheList = (unit: Pick<LocUnitFields, "soldOn" | "onLoc">) => unit.soldOn === null || unit.onLoc;

// What importing a unit does: adds it (new to the tab), leaves it as it is
// (on the list already), or leaves it out (the tab has it sold, and paid
// off if it was on the LOC: an old sheet doesn't bring it back).
export type LocFate = "new" | "already" | "sold";
// "On the tab": a unit we own is on the LOC tab, never owed on the LOC.
export const LOC_FATE_LABELS: Record<LocFate, string> = { new: "New: added", already: "On the tab already", sold: "Sold already" };

// The tab's units an import's unit is, and so its fate. A unit with no
// stock # or whole VIN is one alike the tab has that no earlier row took
// (taken: their ids), on the list first, so two alike units in a sheet
// stay two and the sheet again adds neither.
export function fateOnLoc<T extends LocTabUnit>(index: LocUnitIndex<T>, unit: Known, taken: Set<string>): { fate: LocFate; units: T[] } {
  let found = index.same(unit);
  if (found.length === 0) {
    const alike = index.alike(unit).filter((other) => !taken.has(other.id));
    const pick = alike.find(onTheList) ?? alike[0];
    if (pick) {
      taken.add(pick.id);
      found = [pick];
    }
  }
  const listed = found.filter(onTheList);
  if (listed.length > 0) return { fate: "already", units: listed };
  return found.length > 0 ? { fate: "sold", units: found } : { fate: "new", units: [] };
}

// What the preview asks the server for, so it finds every unit of the tab
// an import's units could be (with the ones on the list): the stock #s
// they go by (as stockMatchKey has them) and their whole VINs, and whether
// any has neither.
export type LocTabQuery = { stocks: string[]; vins: string[]; alike: boolean };
export const MAX_LOC_TAB_KEYS = MAX_LOC_IMPORT_ROWS;
export function locTabQuery(units: readonly UnitIds[]): LocTabQuery {
  const stocks = new Set<string>();
  const vins = new Set<string>();
  let alike = false;
  for (const unit of units) {
    const stock = stockOf(unit);
    const vin = wholeVin(unit);
    if (stock) stocks.add(stockMatchKey(stock));
    if (vin) vins.add(vin);
    if (!stock && !vin) alike = true;
  }
  return { stocks: [...stocks], vins: [...vins], alike };
}

// The sheet balanced with the LOC tab, before anything's imported: each
// row's fate, each section's units and cost on the sheet and on the tab
// once the new ones are in, and why they differ. A section the sheet has
// no units in (a lender's list has none we own) isn't compared.
export type LocBalance = {
  fates: Map<LocImportRow, { fate: LocFate; units: LocTabUnit[] }>;
  counts: Record<LocFate, number>;
  sheet: Record<LocSection, Tally>;
  tab: Record<LocSection, Tally>;
  compared: LocSection[];
  // A row the tab has more than once: the copies to remove.
  twice: { row: LocImportRow; units: LocTabUnit[] }[];
  // On the tab's list, and no row of the sheet.
  notOnSheet: LocTabUnit[];
  // On the sheet, sold (and paid off) on the tab.
  sold: { row: LocImportRow; unit: LocTabUnit }[];
  // In the other section on the tab (paid off on one, not the other).
  moved: { row: LocImportRow; unit: LocTabUnit }[];
  // At another cost on the tab.
  costs: { row: LocImportRow; unit: LocTabUnit }[];
  balanced: boolean;
};

export function balanceWithLoc(units: readonly LocImportRow[], tab: readonly LocTabUnit[]): LocBalance {
  const index = locUnitIndex(tab);
  const taken = new Set<string>();
  const fates = new Map<LocImportRow, { fate: LocFate; units: LocTabUnit[] }>();
  const counts: Record<LocFate, number> = { new: 0, already: 0, sold: 0 };
  const sheet: Record<LocSection, Tally> = { owned: { units: 0, cost: 0 }, loc: { units: 0, cost: 0 } };
  const tally: Record<LocSection, Tally> = { owned: { units: 0, cost: 0 }, loc: { units: 0, cost: 0 } };
  const count = (into: Tally, cost: Cents) => {
    into.units++;
    into.cost += cost;
  };
  const matched = new Set<string>();
  const balance: Omit<LocBalance, "fates" | "counts" | "sheet" | "tab" | "compared" | "balanced"> = { twice: [], notOnSheet: [], sold: [], moved: [], costs: [] };
  for (const row of units) {
    const found = fateOnLoc(index, row, taken);
    fates.set(row, found);
    counts[found.fate]++;
    count(sheet[sectionOf(row)], row.cost);
    // Once imported, a new one's on the tab as the sheet has it.
    if (found.fate === "new") count(tally[sectionOf(row)], row.cost);
    if (found.fate === "sold") balance.sold.push({ row, unit: found.units[0] });
    if (found.fate !== "already") continue;
    for (const unit of found.units) matched.add(unit.id);
    if (found.units.length > 1) balance.twice.push({ row, units: found.units });
    const [unit] = found.units;
    if (unit.onLoc !== row.onLoc) balance.moved.push({ row, unit });
    else if (unit.cost !== row.cost) balance.costs.push({ row, unit });
  }
  const compared = LOC_SECTIONS.filter((each) => sheet[each].units > 0);
  for (const unit of tab) {
    if (!onTheList(unit) || !compared.includes(sectionOf(unit))) continue;
    count(tally[sectionOf(unit)], unit.cost);
    if (!matched.has(unit.id)) balance.notOnSheet.push(unit);
  }
  const balanced = compared.every((each) => sheet[each].units === tally[each].units && sheet[each].cost === tally[each].cost) && balance.twice.length === 0 && balance.moved.length === 0;
  return { fates, counts, sheet, tab: tally, compared, ...balance, balanced };
}

// What a tab's unit is, for the balance: "2026 RZR 900 · 168072".
export const tabUnitLabel = (unit: Pick<LocTabUnit, "unitYear" | "model" | "stockNumber">) => [locUnitLabel(unit), unit.stockNumber].filter(Boolean).join(" · ");

// --- Making the tab match the sheet ----------------------------------------------------

// What the preview saw of a tab's unit. A change is made only while the
// unit is still as it was seen, so nothing done on the tab since is undone.
export type LocSeen = Pick<LocTabUnit, "onLoc" | "cost" | "freeFloorEnds" | "soldOn" | "paidOffOn">;
const seenOf = (unit: LocTabUnit): LocSeen => ({ onLoc: unit.onLoc, cost: unit.cost, freeFloorEnds: unit.freeFloorEnds, soldOn: unit.soldOn, paidOffOn: unit.paidOffOn });

// A unit as the sheet has it: its section, its cost, and its free floor's
// last day (if the sheet has one).
export type LocMatchSet = { onLoc?: boolean; cost?: Cents; freeFloorEnds?: string };

// The LOC tab made to match the sheet (from balanceWithLoc):
// - updates: each unit the sheet has, put in the sheet's section, at its
//   cost and with its free floor's last day. A sold unit still owed stays
//   on the LOC: off it, it's paid off, which the tab marks with the day.
// - copies: a unit the tab has more than once, its extra copies removed;
//   the copy kept is a trade-in tied to its NUSR sale, then the one with
//   the stock # as the sheet writes it, in the sheet's section, at its
//   cost, then the first added.
// - extras: on the tab's list and on no row of the sheet, removed (the
//   page lets each be kept: the sheet may be missing one).
// The units the tab has sold are left as they are, and the new ones are
// the import's to add.
export type LocMatchUpdate = { row: LocImportRow; unit: LocTabUnit; set: LocMatchSet };
export type LocMatchCopy = { row: LocImportRow; unit: LocTabUnit; kept: LocTabUnit };
export type LocMatchPlan = { updates: LocMatchUpdate[]; copies: LocMatchCopy[]; extras: LocTabUnit[] };

function keptCopy(row: LocImportRow, copies: readonly LocTabUnit[]): LocTabUnit {
  const score = (unit: LocTabUnit) =>
    (unit.tradeSaleId ? 8 : 0) +
    (row.stockNumber !== null && unit.stockNumber?.toLowerCase() === row.stockNumber.toLowerCase() ? 4 : 0) +
    (unit.onLoc === row.onLoc ? 2 : 0) +
    (unit.cost === row.cost ? 1 : 0);
  // The tab's units come oldest first: on a tie, the first added.
  return copies.reduce((best, unit) => (score(unit) > score(best) ? unit : best));
}

export function locMatchPlan(balance: LocBalance): LocMatchPlan {
  const plan: LocMatchPlan = { updates: [], copies: [], extras: [...balance.notOnSheet] };
  for (const [row, { fate, units }] of balance.fates) {
    if (fate !== "already" || units.length === 0) continue;
    const unit = keptCopy(row, units);
    for (const copy of units) if (copy !== unit) plan.copies.push({ row, unit: copy, kept: unit });
    const set: LocMatchSet = {};
    if (unit.onLoc !== row.onLoc && !(unit.soldOn !== null && unit.onLoc)) set.onLoc = row.onLoc;
    if (unit.cost !== row.cost) set.cost = row.cost;
    if (row.freeFloorEnds !== null && unit.freeFloorEnds !== row.freeFloorEnds) set.freeFloorEnds = row.freeFloorEnds;
    if (Object.keys(set).length > 0) plan.updates.push({ row, unit, set });
  }
  return plan;
}

// A change as the browser sends it (with what it saw) and the server reads
// it again (readLocMatchChange): a unit set as the sheet has it, or an
// extra copy (with the copy it leaves) or an extra unit removed.
export type LocMatchChange = { id: string; seen: LocSeen } & ({ set: LocMatchSet } | { remove: "copy"; kept: string } | { remove: "extra" });

// The plan's changes, less the extras the page was told to keep.
export function locMatchChanges(plan: LocMatchPlan, keep: ReadonlySet<string> = new Set()): LocMatchChange[] {
  return [
    ...plan.updates.map(({ unit, set }): LocMatchChange => ({ id: unit.id, seen: seenOf(unit), set })),
    ...plan.copies.map(({ unit, kept }): LocMatchChange => ({ id: unit.id, seen: seenOf(unit), remove: "copy", kept: kept.id })),
    ...plan.extras.filter((unit) => !keep.has(unit.id)).map((unit): LocMatchChange => ({ id: unit.id, seen: seenOf(unit), remove: "extra" })),
  ];
}

const isDay = (value: unknown): value is string => typeof value === "string" && parseIsoDate(value) === value;
const isCost = (value: unknown): value is Cents => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_AMOUNT_CENTS;
const isId = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 64;

// A change as the browser sent it, checked; null if it isn't one.
export function readLocMatchChange(entry: unknown): LocMatchChange | null {
  if (!entry || typeof entry !== "object") return null;
  const { id, seen, set, remove, kept } = entry as Record<string, unknown>;
  if (!isId(id) || !seen || typeof seen !== "object") return null;
  const saw = seen as Record<string, unknown>;
  const dayOrNone = (value: unknown) => value === null || isDay(value);
  if (typeof saw.onLoc !== "boolean" || !isCost(saw.cost) || !dayOrNone(saw.freeFloorEnds) || !dayOrNone(saw.soldOn) || !dayOrNone(saw.paidOffOn)) return null;
  const checkedSeen: LocSeen = {
    onLoc: saw.onLoc,
    cost: saw.cost,
    freeFloorEnds: saw.freeFloorEnds as string | null,
    soldOn: saw.soldOn as string | null,
    paidOffOn: saw.paidOffOn as string | null,
  };
  if (remove === "extra" && set === undefined) return { id, seen: checkedSeen, remove };
  if (remove === "copy" && set === undefined) return isId(kept) && kept !== id ? { id, seen: checkedSeen, remove, kept } : null;
  if (remove !== undefined || !set || typeof set !== "object") return null;
  const to = set as Record<string, unknown>;
  const checkedSet: LocMatchSet = {};
  if (to.onLoc !== undefined) {
    if (typeof to.onLoc !== "boolean") return null;
    checkedSet.onLoc = to.onLoc;
  }
  if (to.cost !== undefined) {
    if (!isCost(to.cost)) return null;
    checkedSet.cost = to.cost;
  }
  if (to.freeFloorEnds !== undefined) {
    if (!isDay(to.freeFloorEnds)) return null;
    checkedSet.freeFloorEnds = to.freeFloorEnds;
  }
  return Object.keys(checkedSet).length > 0 ? { id, seen: checkedSeen, set: checkedSet } : null;
}
