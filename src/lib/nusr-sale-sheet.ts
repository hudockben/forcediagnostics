// One NUSR sale on paper (its Print or PDF, /nusr/[id]/print): what was
// typed, in the sale form's sections under its labels, with the stickers
// and plates logged with the sale and the units traded in on it, and what
// it comes to, as the form's panel shows it. Every section is there, the
// blanks too, so each sale's sheet reads the same and a blank can be
// filled in by hand. Pure: the page lays it out.

import {
  SALE_LABELS,
  UNIT_TYPE_LABELS,
  formatDay,
  formatMoney,
  formatPct,
  formatRate,
  saleFlags,
  unitLabel,
  type Cents,
  type FiguredSale,
  type MoneyField,
} from "@/lib/nusr-rules";
import { entryLabel, type StickerEntryFields } from "@/lib/sticker-log-rules";

// A line of a section: what it is and what was typed ("" for a blank),
// with a word under it (what a sticker is, say).
export type SheetLine = { label: string; value: string; note?: string; mono?: boolean };
// A wide one runs the width of the sheet; the notes are a block of text
// (with room to write, blank).
export type SheetSection = { title: string; lines: SheetLine[]; wide?: boolean; text?: string };
export type SheetFigure = { label: string; value: string; sub?: string; strong?: boolean };
// A unit traded in on the sale, as the LOC tab has it.
export type SheetTradeIn = { label: string; vin: string | null; stockNumber: string | null; cost: Cents };

export type SaleSheet = {
  title: string;
  sold: string;
  sections: SheetSection[];
  figures: SheetFigure[];
  // What's still to do, as the form's panel says it.
  toDo: string[];
};

// Each sticker or plate logged with the sale, on a line of its own.
const STICKER_LINE = "Sticker / Plate #";

const line = (label: string, value: string | number | null, extra: Omit<SheetLine, "label" | "value"> = {}): SheetLine => ({
  label,
  value: value === null ? "" : String(value),
  ...extra,
});
const amount = (key: MoneyField, sale: FiguredSale) => line(SALE_LABELS[key], formatMoney(sale[key]));

export function saleSheet(sale: FiguredSale, extras: { stickers: readonly StickerEntryFields[]; tradeIns: readonly SheetTradeIn[] }): SaleSheet {
  const f = sale.figures;
  const flags = saleFlags(sale);
  // Each sticker or plate a line, its number over what it is; a blank line
  // for none.
  const stickers = extras.stickers.length
    ? extras.stickers.map((sticker) => line(STICKER_LINE, sticker.stickerNumber, { note: entryLabel(sticker.plateClass), mono: true }))
    : [line(STICKER_LINE, "")];
  const sections: SheetSection[] = [
    {
      title: "The sale",
      lines: [
        line(SALE_LABELS.soldOn, formatDay(sale.soldOn)),
        line(SALE_LABELS.salesperson, sale.salesperson),
        line(SALE_LABELS.condition, sale.condition === "new" ? "New" : "Used"),
        line(SALE_LABELS.unitType, UNIT_TYPE_LABELS[sale.unitType]),
        line(SALE_LABELS.category, sale.category),
      ],
    },
    {
      title: "Customer",
      lines: [line(SALE_LABELS.customerName, sale.customerName), line(SALE_LABELS.customerPhone, sale.customerPhone), line(SALE_LABELS.customerAddress, sale.customerAddress)],
    },
    {
      title: "Unit",
      lines: [line(SALE_LABELS.vin, sale.vin, { mono: true }), line(SALE_LABELS.unitYear, sale.unitYear), line(SALE_LABELS.unitModel, sale.unitModel), ...stickers],
    },
    { title: "Unit price", lines: (["msrp", "salesPrice", "dealerCost", "unitLabor", "rebate"] as const).map((key) => amount(key, sale)) },
    // Only when a unit was traded in on it.
    ...(extras.tradeIns.length
      ? [
          {
            title: "Trade-in",
            wide: true,
            lines: extras.tradeIns.map((unit) =>
              line("Traded in", unit.label, {
                note: [unit.vin && `VIN ${unit.vin}`, unit.stockNumber && `Stock # ${unit.stockNumber}`, `${formatMoney(unit.cost)} on the LOC`].filter(Boolean).join(" · "),
              }),
            ),
          },
        ]
      : []),
    { title: "Accessories", lines: (["accPrice", "accCost", "accLabor"] as const).map((key) => amount(key, sale)) },
    { title: "Service contract and rewards", lines: (["escPrice", "escCost", "rewards"] as const).map((key) => amount(key, sale)) },
    {
      title: "Financing and payoff",
      lines: [
        // Blank is cash, as the form says.
        line(SALE_LABELS.financeCompany, sale.financeCompany ?? (sale.amountFinanced ? "" : "Cash")),
        amount("amountFinanced", sale),
        amount("downPayment", sale),
        line(SALE_LABELS.fundingReceivedOn, formatDay(sale.fundingReceivedOn)),
        line(SALE_LABELS.paidOn, formatDay(sale.paidOn)),
        line(SALE_LABELS.comsNumber, sale.comsNumber),
      ],
    },
    {
      title: "Holdback and bonus",
      lines: [line(SALE_LABELS.holdbackRateBp, formatRate(sale.holdbackRateBp)), line(SALE_LABELS.bonusRateBp, formatRate(sale.bonusRateBp)), amount("bonusAdjustment", sale)],
    },
    { title: SALE_LABELS.notes, wide: true, lines: [], text: sale.notes ?? "" },
  ];
  return {
    title: `${unitLabel(sale)} to ${sale.customerName}`,
    sold: `Sold ${formatDay(sale.soldOn)}${sale.salesperson ? ` by ${sale.salesperson}` : ""}`,
    sections,
    figures: [
      { label: "Unit profit", value: formatMoney(f.unitProfit), sub: formatPct(f.unitProfitPct) },
      { label: "Acc. profit", value: formatMoney(f.accProfit), sub: formatPct(f.accProfitPct) },
      { label: "ESC profit", value: formatMoney(f.escProfit) },
      { label: "Holdback", value: formatMoney(f.holdback) },
      { label: "Total profit", value: formatMoney(f.totalProfit), sub: formatPct(f.profitPct), strong: true },
      { label: "Total bonus", value: formatMoney(f.totalBonus) },
      { label: "Holdback bonus", value: formatMoney(f.holdbackBonus) },
      { label: "Sales bonus", value: formatMoney(f.salesBonus), strong: true },
      ...(f.discount !== null ? [{ label: "Off MSRP", value: formatMoney(f.discount) }] : []),
    ],
    toDo: [flags.awaitingFunding && "Awaiting funding", flags.notPaidOff && "Not paid off yet"].filter((flag): flag is string => Boolean(flag)),
  };
}
