// System Admin > Activity log: its areas, what each kind of entry says in
// words, how the check of its seals reads, and the log as CSV. No server
// imports, so it's tested on its own (src/lib/audit-log.ts reads the log).

import { RELATION_LABELS, type VehicleRelation } from "@/lib/customer-rules";
import { LOC_LABELS, LOC_SECTION_LABELS } from "@/lib/loc-rules";
import { SALE_LABELS, formatDay, formatMoney, type SaleFields } from "@/lib/nusr-rules";
import { ROLE_LABELS } from "@/lib/permissions";
import { ROLES, type Role } from "@/lib/roles";
import { SUPPLIER_FIELD_LABELS, type SupplierField } from "@/lib/supplier-rules";
import { UNIT_LABELS, type UnitFields } from "@/lib/unit-list-rules";

export const AUDIT_LOG_PAGE_SIZE = 25;

// The filter's areas, by the kinds of record each covers (target_type).
export const AUDIT_AREAS = {
  diagnoses: { label: "Diagnoses", targetTypes: ["diagnosis"] },
  nusr: { label: "NUSR", targetTypes: ["unit_sale"] },
  rebates: { label: "Rebates", targetTypes: ["rebate_invoice"] },
  unitList: { label: "Unit List", targetTypes: ["stock_unit"] },
  loc: { label: "LOC", targetTypes: ["loc_unit"] },
  customers: { label: "Customers", targetTypes: ["customer", "customer_vehicle"] },
  stickers: { label: "Sticker & Plate log", targetTypes: ["sticker", "sticker_stock"] },
  suppliers: { label: "Supplier", targetTypes: ["supplier"] },
  accounts: { label: "Accounts and PINs", targetTypes: ["user"] },
  tablets: { label: "Bay tablets", targetTypes: ["device"] },
  manuals: { label: "Manuals", targetTypes: ["manual", "manual_catalog"] },
} as const satisfies Record<string, { label: string; targetTypes: readonly string[] }>;

export type AuditArea = keyof typeof AUDIT_AREAS;
export const AUDIT_AREA_KEYS = Object.keys(AUDIT_AREAS) as AuditArea[];

// ?area= from the address: one of the areas, or all of them.
export const parseAreaFilter = (value: unknown): AuditArea | null =>
  typeof value === "string" && Object.hasOwn(AUDIT_AREAS, value) ? (value as AuditArea) : null;

export function areaOf(targetType: string): AuditArea | null {
  return AUDIT_AREA_KEYS.find((area) => (AUDIT_AREAS[area].targetTypes as readonly string[]).includes(targetType)) ?? null;
}

export type AuditLogEntry = {
  id: string;
  // Its place in the shop's log, from 1; null only if it was never sealed.
  seq: number | null;
  createdAt: Date;
  // Who did it, by their name then; both null for what the app did itself
  // (a PIN locked after wrong tries, a tablet paired).
  actorUserId: string | null;
  actorName: string | null;
  action: string;
  targetType: string;
  targetId: string;
  details: Record<string, unknown>;
  hash: string | null;
  prevHash: string | null;
};

// A line under an entry's summary: "Reason: test entry". A time is an ISO
// string, shown in the viewer's time zone.
export type AuditFact = { label: string; value: string; time?: true };
export type AuditDescription = { summary: string; facts: AuditFact[] };

const str = (value: unknown) => (typeof value === "string" ? value : typeof value === "number" ? String(value) : "");
const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
const plural = (count: number, one: string, many: string) => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;

// ["phone", "email", "notes"] -> "phone, email and notes"
function inWords(items: string[]) {
  return items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

const CUSTOMER_FIELD_WORDS: Record<string, string> = {
  name: "name",
  phone: "phone number",
  email: "email",
  addressLine1: "address",
  addressLine2: "second address line",
  city: "town",
  state: "state",
  postalCode: "ZIP code",
  notes: "notes",
};

const VEHICLE_FIELD_WORDS: Record<string, string> = {
  relation: "deal",
  relationDate: "date",
  year: "year",
  make: "make",
  model: "model",
  modelNumber: "model number",
  vin: "VIN",
  color: "color",
  notes: "notes",
};

const STICKER_FIELD_WORDS: Record<string, string> = {
  stickerNumber: "number",
  plateClass: "type",
  customerId: "customer",
};

// A unit on the LOC's fields, by name, as an edit lists them.
const LOC_FIELD_WORDS: Record<string, string> = { ...LOC_LABELS, cost: "Cost", onLoc: "On the LOC or ours" };
const LOC_DATES = new Set(["freeFloorEnds", "receivedOn", "paidOffOn", "soldOn"]);

// "2026 RZR 900 50\" - Zenith Blue (stock # 168072)".
const locUnitWords = (d: Record<string, unknown>) => `${str(d.unit) || "a unit"}${str(d.stockNumber) ? ` (stock # ${str(d.stockNumber)})` : ""}`;

// What an entry was: "sticker" (no class) or "Class 1 plate".
const stickerOrPlate = (plateClass: unknown) => (plateClass === 1 || plateClass === 2 ? `Class ${plateClass} plate` : "sticker");

// "50 stickers" or "1 Class 2 plate", from a stock entry's kind and count.
const stockOf = (kind: unknown, count: unknown) => {
  const what = kind === "1" || kind === "2" ? `Class ${kind} plate` : "sticker";
  return `${num(count).toLocaleString("en-US")} ${what}${num(count) === 1 ? "" : "s"}`;
};

// The fields an edit changed, in words: the log names them, never what
// they were or are.
function fieldsInWords(value: unknown, words: Record<string, string>) {
  const fields = Array.isArray(value) ? value.filter((field): field is string => typeof field === "string") : [];
  return inWords(fields.map((field) => words[field] ?? field));
}

const roleLabel = (value: unknown) =>
  typeof value === "string" && (ROLES as readonly string[]).includes(value) ? ROLE_LABELS[value as Role] : str(value);

const relationLabel = (value: unknown) =>
  typeof value === "string" && Object.hasOwn(RELATION_LABELS, value) ? RELATION_LABELS[value as VehicleRelation] : str(value);

// What an entry says in words, without who (shown beside it). Kinds of
// entry this doesn't know yet say what they are and what they were on.
export function describeAuditEntry(entry: Pick<AuditLogEntry, "action" | "targetType" | "targetId" | "details">): AuditDescription {
  const d = entry.details ?? {};
  const facts: AuditFact[] = [];
  const fact = (label: string, value: unknown, time?: true) => {
    const text = str(value);
    if (!text) return;
    facts.push(time && !Number.isNaN(Date.parse(text)) ? { label, value: text, time } : { label, value: text });
  };
  const who = str(d.username) || "an account";
  const summary = (() => {
    switch (entry.action) {
      // Accounts and PINs
      case "account.created":
        return `Added ${who} as ${roleLabel(d.role)}`;
      case "account.updated": {
        const role = d.role as { from?: unknown; to?: unknown } | undefined;
        const name = d.name as { from?: unknown; to?: unknown } | undefined;
        const parts = [
          role && `changed ${who} from ${roleLabel(role.from)} to ${roleLabel(role.to)}`,
          name && `renamed ${who} from ${str(name.from)} to ${str(name.to)}`,
        ].filter(Boolean);
        const text = parts.join(" and ") || `updated ${who}`;
        return text[0].toUpperCase() + text.slice(1);
      }
      case "account.disabled":
        return `Disabled ${who}`;
      case "account.enabled":
        return `Turned ${who} back on`;
      case "account.password_reset":
        return `Reset the password for ${who}`;
      case "pin.set":
        return d.by === "self" ? "Set their own bay tablet PIN" : `Set the bay tablet PIN for ${who}`;
      case "pin.removed":
        return d.by === "self" ? "Removed their own bay tablet PIN" : `Removed the bay tablet PIN for ${who}`;
      case "pin.unlocked":
        return `Unlocked the bay tablet PIN for ${who}`;
      case "pin.locked":
        return d.kind === "hard"
          ? `${who}'s PIN locked until unlocked (too many wrong PINs today)`
          : `${who}'s PIN locked for 15 minutes (wrong PINs)`;

      // Bay tablets
      case "device.pairing_code":
        return `Made a pairing code for ${str(d.name) || "a tablet"}`;
      case "device.paired":
        return `${str(d.name) || "A tablet"} was paired`;
      case "device.removed":
        return `Removed ${str(d.name) || "a tablet"}`;

      // Customers
      case "customer.created":
        return `Added the customer ${str(d.name)}${d.from === "sticker log" ? " from the Sticker & Plate log" : d.from === "NUSR" ? " from the NUSR" : ""}`;
      case "customer.updated": {
        const fields = fieldsInWords(d.fields, CUSTOMER_FIELD_WORDS);
        return fields ? `Changed ${str(d.name)}'s ${fields}` : `Updated ${str(d.name)}`;
      }
      case "customer.removed": {
        const vehicles = num(d.vehicles);
        return `Removed the customer ${str(d.name)}${vehicles > 0 ? ` and ${plural(vehicles, "vehicle", "vehicles")}` : ""}`;
      }
      case "vehicle.added":
        fact("Deal", relationLabel(d.relation));
        return `Added the ${str(d.vehicle) || "vehicle"} to a customer's record`;
      case "vehicle.updated": {
        const fields = fieldsInWords(d.fields, VEHICLE_FIELD_WORDS);
        return fields ? `Changed the ${str(d.vehicle) || "vehicle"}'s ${fields}` : `Updated the ${str(d.vehicle) || "vehicle"}`;
      }
      case "vehicle.removed":
        return `Removed the ${str(d.vehicle) || "vehicle"} from a customer's record`;
      case "customers.imported":
        fact("Customers added", num(d.created));
        fact("Already on file", `${num(d.matched)}${num(d.filled) > 0 ? ` (${num(d.filled)} filled in)` : ""}`);
        fact("Vehicles added", num(d.vehiclesAdded));
        if (num(d.failed) > 0) fact("Left out", num(d.failed));
        return `Imported customers from ${str(d.fileName) || "a file"}`;

      // Sticker & Plate log
      case "sticker.logged":
        if (d.from === "NUSR") fact("Logged with", "a sale in the NUSR");
        return d.fromStock
          ? `Handed out ${stickerOrPlate(d.plateClass)} ${str(d.stickerNumber)} from stock`
          : `Logged ${stickerOrPlate(d.plateClass)} ${str(d.stickerNumber)}`;
      case "sticker.updated": {
        const fields = fieldsInWords(d.fields, STICKER_FIELD_WORDS);
        const was = str(d.was);
        return `Corrected ${str(d.stickerNumber)} in the Sticker & Plate log${fields ? `: its ${fields}` : ""}${was ? ` (it was ${was})` : ""}`;
      }
      case "sticker.removed":
        return `Removed ${stickerOrPlate(d.plateClass)} ${str(d.stickerNumber)} from the log`;
      case "stickers.imported":
        fact("Logged", num(d.logged));
        if (num(d.stocked) > 0) fact("On hand", num(d.stocked));
        fact("Already in the log", num(d.already));
        if (num(d.customersAdded) > 0) fact("Customers added", num(d.customersAdded));
        if (num(d.failed) > 0) fact("Left out", num(d.failed));
        return `Imported stickers and plates from ${str(d.fileName) || "a file"}`;
      case "stickers.stocked":
        fact("Numbers", str(d.from) === str(d.to) ? str(d.from) : `${str(d.from)} to ${str(d.to)}`);
        if (num(d.already) > 0) fact("Already in the log", num(d.already));
        return `Added ${stockOf(d.plateClass === 1 || d.plateClass === 2 ? String(d.plateClass) : "sticker", d.added)} to stock`;
      // The counted stock the log kept for a while, before its numbers on hand.
      case "sticker_stock.received":
        fact("Left after", num(d.left));
        return `Added ${stockOf(d.kind, d.quantity)} to the stock`;
      case "sticker_stock.counted":
        if (d.was !== null && d.was !== undefined) fact("Left before the count", num(d.was));
        return `Counted ${stockOf(d.kind, d.quantity)} on hand`;

      // Supplier
      case "supplier.created":
        return `Added the supplier ${str(d.supplierName)} (${str(d.supplierId)})`;
      case "supplier.updated": {
        const fields = fieldsInWords(d.fields, SUPPLIER_FIELD_LABELS as Record<SupplierField, string>);
        return `Changed supplier ${str(d.supplierId)}${fields ? `: ${fields}` : ""}`;
      }
      case "supplier.removed":
        return `Removed the supplier ${str(d.supplierName)} (${str(d.supplierId)})`;
      case "suppliers.imported":
        fact("Added", num(d.created));
        fact("Updated", num(d.updated));
        fact("Unchanged", num(d.unchanged));
        if (num(d.failed) > 0) fact("Left out", num(d.failed));
        return `Imported suppliers from ${str(d.fileName) || "a file"}`;

      // Manuals
      case "manual.added":
        fact("File", d.fileName);
        fact("Pages", num(d.pages) > 0 ? `${num(d.pages)}${num(d.pagesWithoutText) > 0 ? ` (${num(d.pagesWithoutText)} scanned)` : ""}` : "");
        return `Added the manual ${str(d.title) || str(d.fileName)}`;
      case "manual.ocr": {
        const pages = Array.isArray(d.pages) ? d.pages.length : 0;
        fact("Found words on", plural(num(d.pagesGainedText), "page", "pages"));
        if (d.finished === true) fact("Finished", "every scanned page read");
        return `Read ${plural(pages, "scanned page", "scanned pages")} of ${str(d.title) || str(d.fileName)}`;
      }
      case "manual.name_linked":
        return `Linked the file name ${str(d.fileName)} to ${str(d.manualFileName)}, the same file`;
      case "manual_catalog.imported":
        fact("Manuals", num(d.manuals));
        fact("Models", num(d.models));
        return `Imported the model list ${str(d.fileName)}`;

      // NUSR
      case "unit_sale.logged":
        fact("Date", formatDay(str(d.soldOn)));
        fact("Salesman", d.salesperson);
        fact("VIN", d.vin);
        if (typeof d.salesPrice === "number") fact("Sales Price", formatMoney(d.salesPrice));
        if (str(d.tradeIn)) fact("Trade-in, onto the LOC", `${str(d.tradeIn)}${str(d.tradeInStockNumber) ? ` (stock # ${str(d.tradeInStockNumber)})` : ""}`);
        if (str(d.sticker)) fact("Onto the Sticker & Plate log", str(d.sticker));
        return `Logged the sale of ${str(d.unit) || "a unit"} to ${str(d.customerName)}`;
      case "unit_sale.updated": {
        const changes = (d.changes ?? {}) as Record<string, { from?: unknown; to?: unknown }>;
        for (const [key, change] of Object.entries(changes)) {
          const label = SALE_LABELS[key as keyof SaleFields] ?? key;
          const shown = (value: unknown) => (value === null || value === undefined || value === "" ? "blank" : key.endsWith("On") ? formatDay(str(value)) || str(value) : str(value));
          fact(label, `${shown(change.from)} → ${shown(change.to)}`);
        }
        const unlisted = (Array.isArray(d.fields) ? d.fields : []).filter((key): key is string => typeof key === "string" && !(key in changes));
        if (unlisted.length) fact("Also changed", inWords(unlisted.map((key) => (key === "customerId" ? "the customer on file" : (SALE_LABELS[key as keyof SaleFields] ?? key).toLowerCase()))));
        return `Corrected the sale of ${str(d.unit) || "a unit"} to ${str(d.customerName)}`;
      }
      case "unit_sale.removed":
        fact("Date", formatDay(str(d.soldOn)));
        fact("VIN", d.vin);
        if (typeof d.salesPrice === "number") fact("Sales Price", formatMoney(d.salesPrice));
        if (typeof d.totalProfit === "number") fact("Total profit", formatMoney(d.totalProfit));
        if (Array.isArray(d.tradeInsKept) && d.tradeInsKept.length > 0) fact("Its trade-in, kept on the LOC", inWords(d.tradeInsKept.map(str)));
        if (Array.isArray(d.stickersKept) && d.stickersKept.length > 0) fact("Kept on the Sticker & Plate log", inWords(d.stickersKept.map(str)));
        return `Removed the sale of ${str(d.unit) || "a unit"} to ${str(d.customerName)} from the NUSR`;
      case "unit_sales.imported":
        fact("Added", num(d.added));
        fact("Already in the NUSR", num(d.already));
        if (num(d.failed) > 0) fact("Left out", num(d.failed));
        return `Imported sales into the NUSR from ${str(d.fileName) || "a file"}`;

      // Rebates
      case "rebate_invoice.saved":
      case "rebate_invoice.replaced":
      case "rebate_invoice.removed": {
        fact("Invoice date", formatDay(str(d.invoiceDate)));
        fact("Lines", num(d.lines));
        if (d.found !== undefined) fact("Found in the NUSR", num(d.found));
        if (typeof d.amount === "number") fact("Amounts", formatMoney(d.amount));
        fact("Amounts in", d.column);
        fact("File", d.fileName);
        const invoice = str(d.number) ? `rebate invoice ${str(d.number)}` : "a rebate invoice";
        if (entry.action === "rebate_invoice.saved") return `Saved ${invoice}`;
        if (entry.action === "rebate_invoice.replaced") return `Saved ${invoice} again, in place of the one saved before`;
        return `Removed ${invoice} from Rebates`;
      }

      // Unit List
      case "stock_unit.added":
        fact("VIN", d.vin);
        fact("Received", formatDay(str(d.receivedOn)));
        if (typeof d.cost === "number") fact("Cost", formatMoney(d.cost));
        if (typeof d.listPrice === "number") fact("List Price", formatMoney(d.listPrice));
        fact("Invoice", d.invoiceNumber);
        fact("File", d.fileName);
        return `Added ${str(d.unit) || "a unit"} to the Unit List`;
      case "stock_unit.updated": {
        const changes = (d.changes ?? {}) as Record<string, { from?: unknown; to?: unknown }>;
        const money = (key: string) => key === "cost" || key === "listPrice";
        for (const [key, change] of Object.entries(changes)) {
          const label = UNIT_LABELS[key as keyof UnitFields] ?? key;
          const shown = (value: unknown) =>
            value === null || value === undefined || value === "" ? "blank" : money(key) && typeof value === "number" ? formatMoney(value) : key.endsWith("On") ? formatDay(str(value)) || str(value) : str(value);
          fact(label, `${shown(change.from)} → ${shown(change.to)}`);
        }
        const unlisted = (Array.isArray(d.fields) ? d.fields : []).filter((key): key is string => typeof key === "string" && !(key in changes));
        if (unlisted.length) fact("Also changed", inWords(unlisted.map((key) => (UNIT_LABELS[key as keyof UnitFields] ?? key).toLowerCase())));
        if (!("vin" in changes)) fact("VIN", d.vin);
        const unit = str(d.unit) || "a unit";
        if (str(d.filledFrom)) return `Filled in ${unit} on the Unit List from ${str(d.filledFrom)}`;
        const sold = changes.soldOn;
        if (sold && sold.to && !sold.from) return `Marked ${unit} sold on the Unit List`;
        if (sold && !sold.to && sold.from) return `Put ${unit} back in stock on the Unit List`;
        return `Corrected ${unit} on the Unit List`;
      }
      case "stock_units.imported":
        fact("Added", num(d.added));
        fact("Already on the list", num(d.already));
        if (num(d.failed) > 0) fact("Left out", num(d.failed));
        return `Imported units onto the Unit List from ${str(d.fileName) || "a spreadsheet"}`;
      case "stock_unit.removed":
        fact("VIN", d.vin);
        fact("Received", formatDay(str(d.receivedOn)));
        if (typeof d.cost === "number") fact("Cost", formatMoney(d.cost));
        if (typeof d.listPrice === "number") fact("List Price", formatMoney(d.listPrice));
        fact("Sold", formatDay(str(d.soldOn)));
        fact("Invoice", d.invoiceNumber);
        return `Removed ${str(d.unit) || "a unit"} from the Unit List`;
      // LOC
      case "loc_unit.added": {
        if (typeof d.cost === "number") fact("Cost", formatMoney(d.cost));
        fact("Free floor ends", formatDay(str(d.freeFloorEnds)));
        if (d.from === "NUSR") {
          fact("Traded in on", d.sale);
          return `Put the trade-in ${locUnitWords(d)} on the LOC, as ours`;
        }
        if (d.from === "Unit List") return `Put ${locUnitWords(d)} ${d.section === "owned" ? "with the units we own" : "on the LOC"} from the Unit List`;
        return `Added ${locUnitWords(d)} ${d.section === "owned" ? "to the units we own" : "to the LOC"}`;
      }
      case "loc_unit.updated": {
        const changes = (d.changes ?? {}) as Record<string, { from?: unknown; to?: unknown }>;
        for (const [key, change] of Object.entries(changes)) {
          const shown = (value: unknown) => (value === null || value === undefined || value === "" ? "blank" : LOC_DATES.has(key) ? formatDay(str(value)) || str(value) : str(value));
          fact(LOC_FIELD_WORDS[key] ?? key, `${shown(change.from)} → ${shown(change.to)}`);
        }
        const unlisted = (Array.isArray(d.fields) ? d.fields : []).filter((key): key is string => typeof key === "string" && !(key in changes));
        if (unlisted.length) fact("Also changed", inWords(unlisted.map((key) => (LOC_FIELD_WORDS[key] ?? key).toLowerCase())));
        if (typeof d.matched === "string") return `Corrected ${locUnitWords(d)} on the LOC to match ${d.matched || "a sheet"}`;
        return `Corrected ${locUnitWords(d)} on the LOC`;
      }
      case "loc_unit.paid_off":
        if (typeof d.cost === "number") fact("Cost", formatMoney(d.cost));
        fact("Paid off", formatDay(str(d.paidOffOn)));
        return `Marked ${locUnitWords(d)} paid off the LOC${d.sold === true ? "" : ": it's ours now"}`;
      case "loc_unit.sold":
        if (typeof d.cost === "number") fact("Cost", formatMoney(d.cost));
        fact("Sold", formatDay(str(d.soldOn)));
        return `Marked ${locUnitWords(d)} sold${d.section === "loc" ? ", still owed on the LOC" : ""}`;
      case "loc_unit.removed":
        if (typeof d.cost === "number") fact("Cost", formatMoney(d.cost));
        if (d.section === "loc" || d.section === "owned") fact("Was", LOC_SECTION_LABELS[d.section]);
        if (d.why === "copy") fact("Why", `The same unit was on the LOC twice${str(d.kept) ? `: ${str(d.kept)} kept` : ""}`);
        if (d.why === "extra") fact("Why", "Not on the sheet");
        if (typeof d.matched === "string") return `Removed ${locUnitWords(d)} from the LOC to match ${d.matched || "a sheet"}`;
        return `Removed ${locUnitWords(d)} from the LOC`;
      case "loc_units.imported":
        fact("Added", num(d.added));
        fact("Already on the LOC", num(d.already));
        if (num(d.sold) > 0) fact("Sold already, left out", num(d.sold));
        if (num(d.failed) > 0) fact("Left out", num(d.failed));
        if (num(d.cost) > 0) fact("What they cost", formatMoney(num(d.cost)));
        return `Imported units onto the LOC from ${str(d.fileName) || "a file"}`;
      case "loc_units.matched":
        if (num(d.moved) > 0) fact("Moved to the sheet's section", num(d.moved));
        if (num(d.costs) > 0) fact("Cost corrected", num(d.costs));
        if (num(d.dates) > 0) fact("Free floor corrected", num(d.dates));
        if (num(d.copies) > 0) fact("Extra copies removed", num(d.copies));
        if (num(d.extras) > 0) fact("Not on the sheet, removed", num(d.extras));
        if (num(d.skipped) > 0) fact("Changed since, left as they were", num(d.skipped));
        return `Made the LOC match ${str(d.fileName) || "a sheet"}`;

      // Diagnoses
      case "diagnosis.deleted": {
        fact("Unit", [str(d.unit), str(d.vin) && `VIN ${str(d.vin)}`].filter(Boolean).join(" · "));
        fact("Started by", d.startedByName);
        fact("Started", d.startedAt, true);
        fact("Messages", num(d.messages));
        fact("Status", d.status === "solved" ? `Solved: ${str(d.fix)}` : "Open");
        fact("Customer", d.customerName);
        fact("Reason", d.reason);
        return `Deleted the diagnosis “${str(d.title)}”`;
      }
      default:
        return `${entry.action} on ${entry.targetType} ${entry.targetId}`;
    }
  })();
  return { summary, facts };
}

// Who an entry was by, as shown.
export const authorOf = (entry: Pick<AuditLogEntry, "actorUserId" | "actorName">) =>
  entry.actorName ?? (entry.actorUserId ? "An account since removed" : "The app");

// The check of a shop's seals (verifyAuditLog in src/lib/audit-log.ts).
export type AuditLogCheck = {
  entries: number;
  // The entry the chain first stops holding at, and why, if it does.
  broken: { seq: number; reason: "changed" | "missing" | "relinked" } | null;
  // Entries without a seal: added while the seal's trigger was off.
  unsealed: number;
  // The last entry, whose hash stands for the whole log up to it.
  last: { seq: number; hash: string; createdAt: Date } | null;
};

// What the check says, in words.
export function checkInWords(check: AuditLogCheck): { ok: boolean; text: string } {
  if (check.broken) {
    const at = `entry #${check.broken.seq.toLocaleString("en-US")}`;
    const why = {
      changed: `${at} was changed after it was written: it no longer matches its seal`,
      missing: `an entry is missing before ${at}: one was taken out`,
      relinked: `the entry before ${at} isn't the one it was sealed after: one was changed or taken out`,
    }[check.broken.reason];
    return { ok: false, text: `The log doesn't check out: ${why}.` };
  }
  if (check.unsealed > 0) {
    return {
      ok: false,
      text: `The log doesn't check out: ${plural(check.unsealed, "entry was", "entries were")} added without a seal, behind the app's back.`,
    };
  }
  if (check.entries === 0) return { ok: true, text: "Nothing in the log yet." };
  return {
    ok: true,
    text: `The log checks out: ${check.entries === 1 ? "its one entry is" : `all ${check.entries.toLocaleString("en-US")} entries are`} as written, with none taken out.`,
  };
}

// A hash, shortened to show: "3f9a1c2d…c1d2".
export const shortHash = (hash: string) => (hash.length > 16 ? `${hash.slice(0, 12)}…${hash.slice(-4)}` : hash);

// "2026-10-30 15:04:05" in the time zone, which a spreadsheet reads as a
// date and time.
function dateTime(date: Date, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
}

// The log as CSV, oldest first, for a spreadsheet or to keep: each entry in
// words, and as stored, with its hash and the one before it, so a copy kept
// elsewhere shows later whether the log still holds the same entries. A
// byte order mark for Excel, and a cell starting with = + - or @ kept as
// text.
export function auditLogCsv(entries: AuditLogEntry[], timeZone = "America/New_York"): string {
  const cell = (value: string) => {
    const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const lines = [
    "#,When,Who,What,Details,Area,Action,Record,Fingerprint,Previous fingerprint,Data",
    ...entries.map((entry) => {
      const { summary, facts } = describeAuditEntry(entry);
      const area = areaOf(entry.targetType);
      return [
        entry.seq === null ? "" : String(entry.seq),
        dateTime(entry.createdAt, timeZone),
        authorOf(entry),
        summary,
        facts.map((f) => `${f.label}: ${f.time ? dateTime(new Date(f.value), timeZone) : f.value}`).join("; "),
        area ? AUDIT_AREAS[area].label : "",
        entry.action,
        `${entry.targetType} ${entry.targetId}`,
        entry.hash ?? "",
        entry.prevHash ?? "",
        JSON.stringify(entry.details ?? {}),
      ]
        .map(cell)
        .join(",");
    }),
  ];
  return `﻿${lines.join("\r\n")}\r\n`;
}
