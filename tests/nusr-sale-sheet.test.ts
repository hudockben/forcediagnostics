// One NUSR sale on paper (src/lib/nusr-sale-sheet.ts): its sections in the
// sale form's order under its labels, the stickers and plates logged with
// it in the Unit section, a trade-in when there is one, the blanks kept,
// and what it comes to as the form's panel shows it. Made-up sales only.
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { DEFAULT_BONUS_RATE_BP, DEFAULT_HOLDBACK_RATE_BP, withFigures, type FiguredSale, type SaleFields } from "../src/lib/nusr-rules";
import { saleSheet, type SaleSheet } from "../src/lib/nusr-sale-sheet";

const BLANK: SaleFields = {
  soldOn: "2026-01-02",
  salesperson: null,
  customerName: "Dana Quillfeather",
  customerAddress: null,
  customerPhone: null,
  unitYear: null,
  unitModel: null,
  condition: "new",
  unitType: "whole_good",
  vin: null,
  category: null,
  notes: null,
  financeCompany: null,
  fundingReceivedOn: null,
  paidOn: null,
  comsNumber: null,
  msrp: null,
  salesPrice: null,
  dealerCost: null,
  unitLabor: null,
  rebate: null,
  accPrice: null,
  accCost: null,
  accLabor: null,
  escPrice: null,
  escCost: null,
  rewards: null,
  amountFinanced: null,
  downPayment: null,
  bonusAdjustment: null,
  holdbackRateBp: DEFAULT_HOLDBACK_RATE_BP,
  bonusRateBp: DEFAULT_BONUS_RATE_BP,
};
const sale = (fields: Partial<SaleFields>): FiguredSale => withFigures({ ...BLANK, ...fields });

const ranger = sale({
  soldOn: "2026-03-14",
  salesperson: "Sam Ortiz",
  customerPhone: "(814) 555-0101",
  customerAddress: "12 Example Rd, Anytown, PA 16601",
  unitYear: 2026,
  unitModel: "Rngr 570 NS",
  vin: "4XARAA578TE000001",
  category: "UTV",
  msrp: 1_599_900,
  salesPrice: 1_450_000,
  dealerCost: 1_275_025,
  unitLabor: 15_000,
  rebate: 30_000,
  accPrice: 120_000,
  accCost: 80_000,
  accLabor: 10_000,
  escPrice: 99_900,
  escCost: 45_000,
  rewards: 2_500,
  financeCompany: "Keystone Credit",
  amountFinanced: 1_000_000,
  downPayment: 200_000,
  comsNumber: "C-1001",
  bonusAdjustment: -5_000,
  notes: "Plow & winch installed.\nDelivered Saturday.",
});

// A section's lines as [label, value, note], by its title.
const linesOf = (sheet: SaleSheet, title: string) => {
  const section = sheet.sections.find((entry) => entry.title === title);
  assert.ok(section, `no ${title} section`);
  return section.lines.map((line) => [line.label, line.value, line.note ?? null]);
};

describe("a sale's printout", () => {
  test("the stickers and plates logged with it in the Unit section, each number over what it is", () => {
    const sheet = saleSheet(ranger, {
      stickers: [
        { stickerNumber: "90W14", plateClass: 1 },
        { stickerNumber: "T280400", plateClass: null },
      ],
      tradeIns: [],
    });
    assert.deepEqual(linesOf(sheet, "Unit"), [
      ["VIN", "4XARAA578TE000001", null],
      ["Year", "2026", null],
      ["Model", "Rngr 570 NS", null],
      ["Sticker / Plate #", "90W14", "Class 1 plate"],
      ["Sticker / Plate #", "T280400", "Sticker"],
    ]);
    // In type you can read across a counter, as the VIN is.
    const unit = sheet.sections.find((entry) => entry.title === "Unit")!;
    assert.deepEqual(
      unit.lines.map((line) => line.mono ?? false),
      [true, false, false, true, true],
    );
    // None: a blank line, to write one in.
    assert.deepEqual(linesOf(saleSheet(ranger, { stickers: [], tradeIns: [] }), "Unit").at(-1), ["Sticker / Plate #", "", null]);
  });

  test("every section of the sale form, in its order, with what was typed under its labels", () => {
    const sheet = saleSheet(ranger, { stickers: [{ stickerNumber: "93Y67", plateClass: 2 }], tradeIns: [] });
    assert.equal(sheet.title, "2026 Rngr 570 NS to Dana Quillfeather");
    assert.equal(sheet.sold, "Sold 3/14/2026 by Sam Ortiz");
    assert.deepEqual(
      sheet.sections.map((section) => section.title),
      ["The sale", "Customer", "Unit", "Unit price", "Accessories", "Service contract and rewards", "Financing and payoff", "Holdback and bonus", "Notes"],
    );
    assert.deepEqual(linesOf(sheet, "The sale"), [
      ["Date", "3/14/2026", null],
      ["Salesman", "Sam Ortiz", null],
      ["New/Used", "New", null],
      ["Type", "New whole good", null],
      ["Category", "UTV", null],
    ]);
    assert.deepEqual(linesOf(sheet, "Customer"), [
      ["Customer Name", "Dana Quillfeather", null],
      ["Phone", "(814) 555-0101", null],
      ["Address", "12 Example Rd, Anytown, PA 16601", null],
    ]);
    assert.deepEqual(linesOf(sheet, "Unit price"), [
      ["MSRP", "$15,999.00", null],
      ["Sales Price", "$14,500.00", null],
      ["Dealer Cost", "$12,750.25", null],
      ["Unit Labor", "$150.00", null],
      ["Polaris Rebate", "$300.00", null],
    ]);
    assert.deepEqual(linesOf(sheet, "Financing and payoff"), [
      ["Finance Company", "Keystone Credit", null],
      ["Amt Financed", "$10,000.00", null],
      ["Down Pymt", "$2,000.00", null],
      ["Funding Rec'd", "", null],
      ["Date Paid", "", null],
      ["COMS #", "C-1001", null],
    ]);
    assert.deepEqual(linesOf(sheet, "Holdback and bonus"), [
      ["Holdback %", "4%", null],
      ["Bonus %", "10%", null],
      ["Bonus adjustment", "-$50.00", null],
    ]);
    const notes = sheet.sections.at(-1)!;
    assert.deepEqual([notes.text, notes.wide], ["Plow & winch installed.\nDelivered Saturday.", true]);
    // Still to do, as the form's panel says.
    assert.deepEqual(sheet.toDo, ["Awaiting funding", "Not paid off yet"]);
  });

  test("what it comes to, as the form's panel shows it", () => {
    const sheet = saleSheet(ranger, { stickers: [], tradeIns: [] });
    assert.deepEqual(
      sheet.figures.map((figure) => [figure.label, figure.value, figure.sub ?? null, figure.strong ?? false]),
      [
        ["Unit profit", "$1,899.75", "13.10%", false],
        ["Acc. profit", "$300.00", "25.00%", false],
        ["ESC profit", "$549.00", null, false],
        ["Holdback", "$639.96", null, false],
        ["Total profit", "$3,413.71", "20.44%", true],
        ["Total bonus", "$341.37", null, false],
        ["Holdback bonus", "$64.00", null, false],
        ["Sales bonus", "$227.37", null, true],
        ["Off MSRP", "$1,499.00", null, false],
      ],
    );
  });

  test("a trade-in when there is one; blanks kept, a blank finance company being cash", () => {
    const trade = sale({ soldOn: "2026-02-01", customerName: "Rhett Carver", condition: "used", unitType: "trade", salesPrice: 600_000, dealerCost: 450_000, paidOn: "2026-02-02" });
    const sheet = saleSheet(trade, {
      stickers: [],
      tradeIns: [
        { label: "2019 Spmn 570", vin: "4XASEA570KA000002", stockNumber: "T-118", cost: 350_000 },
        { label: "2008 Outlaw 90", vin: null, stockNumber: null, cost: 20_000 },
      ],
    });
    assert.equal(sheet.title, "Unit to Rhett Carver");
    assert.equal(sheet.sold, "Sold 2/1/2026");
    assert.deepEqual(linesOf(sheet, "Trade-in"), [
      ["Traded in", "2019 Spmn 570", "VIN 4XASEA570KA000002 · Stock # T-118 · $3,500.00 on the LOC"],
      ["Traded in", "2008 Outlaw 90", "$200.00 on the LOC"],
    ]);
    assert.equal(sheet.sections[4].title, "Trade-in");
    assert.equal(sheet.sections[4].wide, true);
    assert.deepEqual(linesOf(sheet, "Accessories"), [
      ["Acc. Sales Price", "", null],
      ["Acc. Cost", "", null],
      ["Acc. Labor", "", null],
    ]);
    assert.deepEqual(linesOf(sheet, "Financing and payoff")[0], ["Finance Company", "Cash", null]);
    assert.deepEqual(linesOf(sheet, "The sale").slice(2, 4), [
      ["New/Used", "Used", null],
      ["Type", "Trade", null],
    ]);
    assert.equal(sheet.sections.at(-1)!.text, "");
    // No MSRP: nothing off it; used and paid for in cash, nothing to do.
    assert.equal(
      sheet.figures.find((figure) => figure.label === "Off MSRP"),
      undefined,
    );
    assert.deepEqual(sheet.toDo, []);
  });
});
