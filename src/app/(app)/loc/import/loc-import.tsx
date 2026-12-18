"use client";

import Link from "next/link";
import { useDeferredValue, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";

import { Badge, Notice } from "@/components/app/ui";
import { inputBaseClass, labelClass, primaryLinkClass, secondaryButtonClass } from "@/components/hud";
import { parseCsv } from "@/lib/csv";
import { pastedDelimiter, readSpreadsheet, reportCsv, type Sheet } from "@/lib/customer-import-rules";
import {
  LOC_FATE_LABELS,
  LOC_IMPORT_FIELDS,
  LOC_IMPORT_LABELS,
  MAX_LOC_IMPORT_BATCH,
  balanceWithLoc,
  findLocHeader,
  importedLabel,
  locColumns,
  locMatchChanges,
  locMatchPlan,
  locTabQuery,
  planLocImport,
  tabUnitLabel,
  type LocBalance,
  type LocFate,
  type LocImportField,
  type LocImportNote,
  type LocImportOutcome,
  type LocImportPlan,
  type LocImportRow,
  type LocMatchChange,
  type LocMatchPlan,
  type LocTabUnit,
} from "@/lib/loc-import-rules";
import { LOC_SECTION_LABELS, sectionOf, type LocSection, type Tally } from "@/lib/loc-rules";
import { formatDay, formatMoney } from "@/lib/nusr-rules";

import { checkLocTabAction, importLocUnitsAction, matchLocTabAction } from "../actions";

// Importing units onto the LOC, in the browser: the shop's LOC sheet (or
// the tab's own download, or the lender's list of units on the line) as a
// file, or rows pasted from one. Each column is matched to a field by its
// heading (and can be changed); the sheet's WE OWN and "we owe on LOC"
// marks put each unit in its section. The preview checks the LOC tab first
// and says what's new, what's on it already and what it has sold, and
// balances the sheet with the tab (what's on one and not the other, twice,
// in the other section or at another cost); Import sends them in batches,
// and the server checks each again. A unit the LOC has already is left as
// it is, and one it's sold isn't brought back, so the same file again, or
// the lender's next list, adds only what's new. What would make the tab
// match the sheet (each unit in its section, at its cost and free floor,
// no copies, nothing the sheet hasn't) is listed, and made once it's
// confirmed; the tab's then checked again.

type Loaded = { name: string; sheets: Sheet[] };
type MatchRun = { state: "running" | "done" | "stopped"; sent: number; total: number; made: number; skipped: number; error?: string };
type Run = {
  state: "running" | "done" | "stopped";
  sent: number;
  total: number;
  units: LocImportRow[];
  outcomes: LocImportOutcome[];
  error?: string;
};

const selectClass = `${inputBaseClass} h-11 appearance-none pr-9 text-sm`;
const plural = (count: number, one: string, many: string) => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
const columnLetter = (index: number) => {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
};

function Chevron() {
  return (
    <svg aria-hidden viewBox="0 0 20 20" className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 fill-none stroke-ink-muted" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="m5 8 5 5 5-5" />
    </svg>
  );
}

function download(fileName: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const FATE_TONES: Record<LocFate, "glow" | "neutral" | "trail"> = { new: "glow", already: "neutral", sold: "trail" };
const SHOWN = 50;

// A unit of the tab, opened in a new tab so the import stays as it is.
function TabUnitLink({ unit, children }: { unit: LocTabUnit; children?: ReactNode }) {
  return (
    <a href={`/loc/${unit.id}`} target="_blank" rel="noopener" className="text-glow/90 hover:text-glow hover:underline">
      {children ?? tabUnitLabel(unit)}
    </a>
  );
}

const RowNumber = ({ row }: { row: LocImportRow }) => <span className="font-mono text-xs text-ink-muted">Row {row.row}:</span>;

// One reason the sheet and the tab differ, and the units it's about.
function Differs({ title, help, items, data, all = false }: { title: string; help: string; items: ReactNode[]; data: string; all?: boolean }) {
  if (items.length === 0) return null;
  const shown = all ? items : items.slice(0, SHOWN);
  return (
    <div className="space-y-1" data-loc-balance-differs={data}>
      <h4 className="text-sm font-medium text-ink">
        {title} <span className="font-normal text-ink-muted">({items.length.toLocaleString("en-US")})</span>
      </h4>
      <p className="text-xs text-ink-muted">{help}</p>
      <ul className="max-h-56 space-y-0.5 overflow-y-auto rounded-lg border border-white/10 bg-forest-950/40 p-3 text-sm text-ink">
        {shown.map((item, index) => (
          <li key={index}>{item}</li>
        ))}
        {items.length > shown.length && <li className="text-ink-muted">And {plural(items.length - shown.length, "more", "more")}.</li>}
      </ul>
    </div>
  );
}

const tallyText = (tally: Tally) => `${formatMoney(tally.cost)} · ${plural(tally.units, "unit", "units")}`;
const gapText = (sheet: Tally, tab: Tally) => {
  if (sheet.units === tab.units && sheet.cost === tab.cost) return "—";
  const cost = tab.cost - sheet.cost;
  const units = tab.units - sheet.units;
  return `${cost < 0 ? "−" : "+"}${formatMoney(Math.abs(cost))} · ${units > 0 ? "+" : units < 0 ? "−" : "±"}${plural(Math.abs(units), "unit", "units")}`;
};

// The sheet balanced with the LOC tab (balanceWithLoc): each section on
// the sheet and on the tab once the new ones are in, and why they differ.
function Balance({ balance }: { balance: LocBalance }) {
  const rows = balance.compared.map((each) => ({ label: LOC_SECTION_LABELS[each], sheet: balance.sheet[each], tab: balance.tab[each] }));
  if (rows.length > 1) {
    const sum = (tallies: Tally[]) => ({ units: tallies.reduce((n, t) => n + t.units, 0), cost: tallies.reduce((n, t) => n + t.cost, 0) });
    rows.push({ label: "Grand total", sheet: sum(rows.map((row) => row.sheet)), tab: sum(rows.map((row) => row.tab)) });
  }
  return (
    <div className="space-y-4 rounded-lg border border-white/10 p-4" data-loc-balance={balance.balanced ? "balanced" : "differs"}>
      <h3 className="text-sm font-semibold text-ink">Balanced with the LOC tab</h3>
      <div className="-mx-4 overflow-x-auto">
        <table className="w-full min-w-[36rem] text-sm">
          <thead>
            <tr className="border-b border-white/10 text-left text-xs text-ink-muted">
              <th scope="col" className="py-2 pr-3 pl-4 font-medium">
                <span className="sr-only">Section</span>
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                This sheet
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                The LOC tab, once imported
              </th>
              <th scope="col" className="py-2 pr-4 pl-3 text-right font-medium">
                Tab over sheet
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/10">
            {rows.map((row) => (
              <tr key={row.label}>
                <th scope="row" className="py-2 pr-3 pl-4 text-left font-medium text-ink">
                  {row.label}
                </th>
                <td className="px-3 py-2 text-right font-mono text-ink tabular-nums">{tallyText(row.sheet)}</td>
                <td className="px-3 py-2 text-right font-mono text-ink tabular-nums">{tallyText(row.tab)}</td>
                <td className={`py-2 pr-4 pl-3 text-right font-mono tabular-nums ${gapText(row.sheet, row.tab) === "—" ? "text-ink-muted" : "text-trail"}`}>{gapText(row.sheet, row.tab)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {balance.compared.length < 2 && (
        <p className="text-xs text-ink-muted">This sheet has no units {balance.compared.includes("loc") ? "we own" : "on the LOC"}, so only {LOC_SECTION_LABELS[balance.compared[0] ?? "loc"]} is compared.</p>
      )}
      {balance.balanced ? (
        <Notice tone="glow" live={false}>
          Balanced: once imported, the LOC tab has every unit on this sheet, once, in the same section, and nothing else.
        </Notice>
      ) : (
        <div className="space-y-4">
          <Differs
            data="twice"
            title="On the LOC tab more than once"
            help="The same unit, added twice (a stock # with and without its zero, or by its VIN once and its stock # once). Open each and remove the extra."
            items={balance.twice.map(({ row, units }) => (
              <>
                <RowNumber row={row} /> {importedLabel(row)} is on the tab {units.length === 2 ? "twice" : `${units.length} times`}: stock #{" "}
                {units.map((unit, index) => (
                  <span key={unit.id}>
                    {index > 0 && (index === units.length - 1 ? " and " : ", ")}
                    <TabUnitLink unit={unit}>{unit.stockNumber ?? tabUnitLabel(unit)}</TabUnitLink>
                  </span>
                ))}
              </>
            ))}
          />
          <Differs
            data="not-on-sheet"
            title="On the LOC tab, not on this sheet"
            help="Sold or paid off and not marked on the tab yet, added by hand or from the Unit List, or missing from the sheet."
            items={balance.notOnSheet.map((unit) => (
              <>
                <TabUnitLink unit={unit} /> · {LOC_SECTION_LABELS[sectionOf(unit)]} · {formatMoney(unit.cost)}
              </>
            ))}
          />
          <Differs
            data="sold"
            title="On this sheet, sold on the LOC tab"
            help="Left out: the tab has them sold (and paid off, if they were on the LOC). Take them off the sheet."
            items={balance.sold.map(({ row, unit }) => (
              <>
                <RowNumber row={row} /> <TabUnitLink unit={unit} />, sold {formatDay(unit.soldOn)}
                {unit.paidOffOn ? ` and paid off ${formatDay(unit.paidOffOn)}` : ""} on the tab
              </>
            ))}
          />
          <Differs
            data="moved"
            title="In the other section on the tab"
            help="Paid off on one and not the other. Mark it paid off on the tab, or move it on the sheet."
            items={balance.moved.map(({ row, unit }) => (
              <>
                <RowNumber row={row} /> <TabUnitLink unit={unit} />: {LOC_SECTION_LABELS[sectionOf(row)]} on the sheet, {LOC_SECTION_LABELS[sectionOf(unit)]} on the tab
              </>
            ))}
          />
          <Differs
            data="costs"
            title="At another cost on the tab"
            help="Correct whichever is wrong: importing leaves the tab's as it is."
            items={balance.costs.map(({ row, unit }) => (
              <>
                <RowNumber row={row} /> <TabUnitLink unit={unit} />: {formatMoney(row.cost)} on the sheet, {formatMoney(unit.cost)} on the tab
              </>
            ))}
          />
        </div>
      )}
    </div>
  );
}

// An extra unit is removed unless it's ticked to stay; a trade-in tied to
// its NUSR sale stays unless it's ticked to go.
const removesExtra = (unit: LocTabUnit, flipped: ReadonlySet<string>) => !unit.tradeSaleId !== flipped.has(unit.id);
const unitName = (unit: LocTabUnit) => (unit.stockNumber ? `stock # ${unit.stockNumber}` : tabUnitLabel(unit));

// What would make the LOC tab match the sheet (locMatchPlan), each change
// listed, made once it's confirmed.
function MatchTab({
  match,
  flipped,
  onFlip,
  onMake,
  busy,
}: {
  match: LocMatchPlan;
  flipped: ReadonlySet<string>;
  onFlip: (id: string) => void;
  onMake: (changes: LocMatchChange[]) => void;
  busy: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  const keep = new Set(match.extras.filter((unit) => !removesExtra(unit, flipped)).map((unit) => unit.id));
  const changes = locMatchChanges(match, keep);
  const moves = match.updates.filter(({ set }) => set.onLoc !== undefined);
  const costs = match.updates.filter(({ set }) => set.cost !== undefined);
  const dates = match.updates.filter(({ set }) => set.freeFloorEnds !== undefined);
  const removing = match.copies.length + match.extras.length - keep.size;
  if (match.updates.length + match.copies.length + match.extras.length === 0) return null;
  return (
    <div className="space-y-4 rounded-lg border border-glow/30 p-4" data-loc-match>
      <div className="space-y-1">
        <h3 className="text-sm font-semibold text-ink">Make the LOC tab match this sheet</h3>
        <p className="text-xs text-ink-muted">
          Changes the tab&apos;s units to what this sheet says. Nothing changes until you confirm, and each change goes in the Activity log. Units the tab has sold are
          left as they are, and new ones are added by Import, below.
        </p>
      </div>
      <Differs
        data="match-moves"
        title="Move to the sheet's section"
        help="Paid off or not, as the sheet has it."
        items={moves.map(({ row, unit, set }) => (
          <>
            <RowNumber row={row} /> <TabUnitLink unit={unit} />: {LOC_SECTION_LABELS[sectionOf(unit)]} → {LOC_SECTION_LABELS[set.onLoc ? "loc" : "owned"]}
          </>
        ))}
      />
      <Differs
        data="match-costs"
        title="Cost as the sheet has it"
        help="The tab's cost is changed to the sheet's."
        items={costs.map(({ row, unit, set }) => (
          <>
            <RowNumber row={row} /> <TabUnitLink unit={unit} />: {formatMoney(unit.cost)} → {formatMoney(set.cost ?? unit.cost)}
          </>
        ))}
      />
      <Differs
        data="match-dates"
        title="Free floor end as the sheet has it"
        help="The tab's last day of free flooring is changed to the sheet's."
        items={dates.map(({ row, unit, set }) => (
          <>
            <RowNumber row={row} /> <TabUnitLink unit={unit} />: {formatDay(unit.freeFloorEnds) || "blank"} → {formatDay(set.freeFloorEnds ?? null)}
          </>
        ))}
      />
      <Differs
        data="match-copies"
        title="Remove the extra copy"
        help="The same unit, on the tab more than once: one copy stays, the one most like the sheet's row."
        items={match.copies.map(({ row, unit, kept }) => (
          <>
            <RowNumber row={row} /> {importedLabel(row)}: <TabUnitLink unit={unit}>{unitName(unit)}</TabUnitLink> removed, <TabUnitLink unit={kept}>{unitName(kept)}</TabUnitLink> kept
          </>
        ))}
      />
      <Differs
        data="match-extras"
        title="Remove: not on this sheet"
        help="Untick any that should stay on the tab (one the sheet is missing). A trade-in from the NUSR stays unless it's ticked."
        all
        items={match.extras.map((unit) => (
          <label key={unit.id} className="flex cursor-pointer items-start gap-2">
            <input type="checkbox" checked={!keep.has(unit.id)} onChange={() => onFlip(unit.id)} disabled={busy} className="mt-1 size-4 accent-glow" data-loc-match-extra={unit.id} />
            <span>
              <TabUnitLink unit={unit} /> · {LOC_SECTION_LABELS[sectionOf(unit)]} · {formatMoney(unit.cost)}
              {unit.tradeSaleId ? " · a trade-in from the NUSR" : ""}
            </span>
          </label>
        ))}
      />
      {confirming && changes.length > 0 ? (
        <div className="space-y-3 rounded-lg border border-trail/40 bg-trail/5 p-3" data-loc-match-confirm>
          <p className="text-sm text-ink">
            Make {plural(changes.length, "change", "changes")} to the LOC tab
            {removing > 0 ? `, removing ${plural(removing, "unit", "units")}` : ""}? The Activity log keeps what each unit was.
          </p>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => {
                setConfirming(false);
                onMake(changes);
              }}
              disabled={busy}
              className={`${primaryLinkClass} disabled:opacity-60`}
              data-loc-match-yes
            >
              Yes, make {plural(changes.length, "change", "changes")}
            </button>
            <button type="button" onClick={() => setConfirming(false)} className={secondaryButtonClass}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => setConfirming(true)} disabled={busy || changes.length === 0} className={`${secondaryButtonClass} disabled:opacity-60`} data-loc-match-start>
          {changes.length === 0 ? "Nothing ticked to change" : `Make the tab match: ${plural(changes.length, "change", "changes")}`}
        </button>
      )}
    </div>
  );
}

function Notes({ notes }: { notes: LocImportNote[] }) {
  if (notes.length === 0) return null;
  const sorted = [...notes].sort((a, b) => a.row - b.row);
  return (
    <div className="space-y-2" data-loc-import-notes>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-ink">{plural(notes.length, "row to look at", "rows to look at")}</h3>
        <button type="button" onClick={() => download("LOC import notes.csv", reportCsv(sorted))} className="min-h-11 text-sm font-medium text-glow/90 hover:text-glow hover:underline">
          Download as CSV
        </button>
      </div>
      <ul className="max-h-72 space-y-1 overflow-y-auto rounded-lg border border-white/10 bg-forest-950/40 p-3 text-sm">
        {sorted.slice(0, 200).map((note, index) => (
          <li key={`${note.row}-${index}`} className={note.skipped ? "text-trail" : "text-ink"}>
            <span className="font-mono text-xs text-ink-muted">Row {note.row}:</span> {note.message}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function LocImport() {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [pasted, setPasted] = useState("");
  const [readError, setReadError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [sheetIndex, setSheetIndex] = useState(0);
  const [headerRow, setHeaderRow] = useState(0);
  const [mapping, setMapping] = useState<(LocImportField | null)[]>([]);
  // Where units go before the sheet marks a section: all of a lender's
  // list is on the LOC.
  const [section, setSection] = useState<LocSection>("loc");
  const [run, setRun] = useState<Run | null>(null);
  // Making the tab match the sheet: how it went, the extras whose box was
  // changed, and how many times the tab's been checked again since.
  const [matchRun, setMatchRun] = useState<MatchRun | null>(null);
  const [flipped, setFlipped] = useState<ReadonlySet<string>>(new Set());
  const [recheck, setRecheck] = useState(0);
  const job = useRef<{ importId: string; name: string; batches: LocImportRow[][]; next: number; sent: number; outcomes: LocImportOutcome[] } | null>(null);
  const fileId = useId();
  const finished = useRef<HTMLHeadingElement>(null);

  const rows = useMemo(() => loaded?.sheets[sheetIndex]?.rows ?? [], [loaded, sheetIndex]);
  const plannedMapping = useDeferredValue(mapping);
  const plan = useMemo(() => (loaded ? planLocImport(rows, headerRow, plannedMapping, { section }) : null), [loaded, rows, headerRow, plannedMapping, section]);
  const running = run?.state === "running";
  const matching = matchRun?.state === "running";
  const ready = mapping.includes("model") && mapping.includes("cost");

  // What the LOC tab has of the plan's units (and every unit on its list),
  // asked for once the plan settles, so the preview says what's new and
  // balances the sheet with the tab before anything is sent, and again
  // once changes are made to it (recheck). The server checks again as it saves.
  const [tabCheck, setTabCheck] = useState<{ plan: LocImportPlan; key: number; tab: LocTabUnit[] } | { plan: LocImportPlan; key: number; error: string } | null>(null);
  const checkable = plan !== null && ready && plan.units.length > 0 && plannedMapping === mapping;
  useEffect(() => {
    if (!plan || !checkable) return;
    let cancelled = false;
    void checkLocTabAction(locTabQuery(plan.units))
      .catch(() => ({ error: "The connection dropped." }))
      .then((result) => {
        if (!cancelled) setTabCheck("error" in result ? { plan, key: recheck, error: result.error } : { plan, key: recheck, tab: result.tab });
      });
    return () => {
      cancelled = true;
    };
  }, [plan, checkable, recheck]);
  const currentCheck = tabCheck?.plan === plan && tabCheck.key === recheck ? tabCheck : null;
  const checking = checkable && currentCheck === null;
  const balance = useMemo(() => (plan && currentCheck && "tab" in currentCheck ? balanceWithLoc(plan.units, currentCheck.tab) : null), [plan, currentCheck]);
  const match = useMemo(() => (balance ? locMatchPlan(balance) : null), [balance]);
  const fresh = useMemo(() => (plan && balance ? plan.units.filter((unit) => balance.fates.get(unit)?.fate === "new") : []), [plan, balance]);
  // A few of them for the preview: what's new first, once the tab's been checked.
  const preview = useMemo(() => {
    if (!plan) return [];
    if (!balance) return plan.units.slice(0, 12);
    return [...fresh, ...plan.units.filter((unit) => balance.fates.get(unit)?.fate !== "new")].slice(0, 12);
  }, [plan, balance, fresh]);

  useEffect(() => {
    if (!running && !matching) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [running, matching]);
  useEffect(() => {
    if (run && run.state !== "running") finished.current?.focus();
  }, [run]);

  function show(next: Loaded, index: number) {
    const sheetRows = next.sheets[index]?.rows ?? [];
    const at = Math.max(0, findLocHeader(sheetRows));
    setLoaded(next);
    setSheetIndex(index);
    setHeaderRow(at);
    setMapping(locColumns(sheetRows[at] ?? []));
    setRun(null);
    setMatchRun(null);
    setFlipped(new Set());
    setReadError(null);
  }

  async function choose(file: File | undefined) {
    if (!file || running) return;
    setReading(true);
    try {
      const result = await readSpreadsheet(file.name, new Uint8Array(await file.arrayBuffer()));
      if ("error" in result) {
        setLoaded(null);
        setReadError(result.error);
        return;
      }
      // The sheet with the LOC's headings, or the first with anything on it.
      const withHeadings = result.sheets.findIndex((sheet) => findLocHeader(sheet.rows) >= 0);
      const first = withHeadings >= 0 ? withHeadings : Math.max(0, result.sheets.findIndex((sheet) => sheet.rows.some((row) => row.some((cell) => cell.trim()))));
      show({ name: file.name, sheets: result.sheets }, first);
    } catch (error) {
      console.error("Couldn't read the LOC file", error);
      setReadError("That file couldn't be read. Check it opens in Excel, then try again.");
    } finally {
      setReading(false);
    }
  }

  function readPasted() {
    const text = pasted.replace(/\r\n?/g, "\n");
    if (!text.trim()) return;
    try {
      show({ name: "pasted rows", sheets: [{ name: "Pasted", rows: parseCsv(text, pastedDelimiter(text)) }] }, 0);
    } catch {
      setReadError("Those rows couldn't be read. Copy them from the spreadsheet again, headings and all.");
    }
  }

  async function send() {
    const current = job.current;
    if (!current) return;
    const units = current.batches.flat();
    const total = units.length;
    setRun({ state: "running", sent: current.sent, total, units, outcomes: [...current.outcomes] });
    while (current.next < current.batches.length) {
      const batch = current.batches[current.next];
      const result = await importLocUnitsAction({ importId: current.importId, fileName: current.name, units: batch }).catch(() => ({ error: "The connection dropped." }));
      if ("error" in result) {
        setRun({ state: "stopped", sent: current.sent, total, units, outcomes: [...current.outcomes], error: result.error });
        return;
      }
      current.outcomes.push(...result.outcomes);
      current.sent += batch.length;
      current.next++;
      setRun({ state: "running", sent: current.sent, total, units, outcomes: [...current.outcomes] });
    }
    job.current = null;
    setRun({ state: "done", sent: total, total, units, outcomes: current.outcomes });
  }

  function start() {
    if (!plan || !loaded || running || plan.units.length === 0) return;
    const batches: LocImportRow[][] = [];
    for (let at = 0; at < plan.units.length; at += MAX_LOC_IMPORT_BATCH) batches.push(plan.units.slice(at, at + MAX_LOC_IMPORT_BATCH));
    job.current = { importId: crypto.randomUUID(), name: loaded.name, batches, next: 0, sent: 0, outcomes: [] };
    void send();
  }

  // The changes that make the tab match the sheet, in batches; then the
  // tab's checked again, so the balance and what's left to change are as
  // it stands.
  async function makeMatch(changes: LocMatchChange[]) {
    if (!loaded || running || matching || changes.length === 0) return;
    const matchId = crypto.randomUUID();
    const total = changes.length;
    let sent = 0;
    let made = 0;
    let skipped = 0;
    setMatchRun({ state: "running", sent, total, made, skipped });
    for (let at = 0; at < total; at += MAX_LOC_IMPORT_BATCH) {
      const batch = changes.slice(at, at + MAX_LOC_IMPORT_BATCH);
      const result = await matchLocTabAction({ matchId, fileName: loaded.name, changes: batch }).catch(() => ({ error: "The connection dropped." }));
      if ("error" in result) {
        setMatchRun({ state: "stopped", sent, total, made, skipped, error: result.error });
        setRecheck((count) => count + 1);
        return;
      }
      sent += batch.length;
      made += result.made;
      skipped += result.skipped;
      setMatchRun({ state: "running", sent, total, made, skipped });
    }
    setMatchRun({ state: "done", sent, total, made, skipped });
    setFlipped(new Set());
    setRecheck((count) => count + 1);
  }

  // Each column's heading and two examples.
  const columns = useMemo(() => {
    const width = Math.max(rows[headerRow]?.length ?? 0, ...rows.slice(headerRow + 1, headerRow + 31).map((row) => row.length));
    return Array.from({ length: width }, (_, column) => {
      const examples: string[] = [];
      for (let index = headerRow + 1; index < rows.length && examples.length < 2; index++) {
        const value = rows[index][column]?.trim();
        if (value) examples.push(value.length > 36 ? `${value.slice(0, 36)}…` : value);
      }
      return { label: rows[headerRow]?.[column]?.trim() || `Column ${columnLetter(column)}`, examples };
    });
  }, [rows, headerRow]);

  // The plan's notes, then what the server left out.
  const notes = useMemo(() => {
    const all = [...(plan?.notes ?? [])];
    run?.outcomes.forEach((outcome) => {
      if (outcome.result === "failed") all.push({ row: outcome.row, message: `Left out: ${outcome.error ?? "it couldn't be saved"}`, skipped: true });
    });
    return all;
  }, [plan, run]);

  if (run && run.state !== "running") {
    const count = (result: LocImportOutcome["result"]) => run.outcomes.filter((outcome) => outcome.result === result).length;
    const added = count("added");
    return (
      <section className="space-y-4 rounded-xl border border-white/10 bg-charcoal-900/70 p-5 sm:p-6" data-loc-import-finished={run.state}>
        <h2 ref={finished} tabIndex={-1} className="text-base font-semibold text-ink focus:outline-none">
          {run.state === "done" ? "Import finished" : "Import stopped"}
        </h2>
        {run.state === "stopped" && (
          <Notice tone="trail">
            Stopped after {run.sent.toLocaleString("en-US")} of {run.total.toLocaleString("en-US")}: {run.error} Carry on sends the rest; nothing already saved is added twice.
          </Notice>
        )}
        <ul className="flex flex-wrap gap-2" data-loc-import-result>
          <li>
            <Badge tone="glow">{added > 0 ? `${plural(added, "unit", "units")} added` : "Nothing new added"}</Badge>
          </li>
          <li>
            <Badge>{plural(count("already"), "already on the tab", "already on the tab")}</Badge>
          </li>
          {count("sold") > 0 && (
            <li>
              <Badge tone="trail">{plural(count("sold"), "sold already, left out", "sold already, left out")}</Badge>
            </li>
          )}
          {count("failed") > 0 && (
            <li>
              <Badge tone="trail">{plural(count("failed"), "left out", "left out")}</Badge>
            </li>
          )}
        </ul>
        <Notes notes={notes} />
        <div className="flex flex-wrap gap-3">
          {run.state === "stopped" ? (
            <button type="button" onClick={() => void send()} className={primaryLinkClass}>
              Carry on
            </button>
          ) : (
            <Link href={`/loc?imported=${added}`} className={primaryLinkClass}>
              View the LOC
            </Link>
          )}
          <button
            type="button"
            onClick={() => {
              job.current = null;
              setRun(null);
              setLoaded(null);
              setPasted("");
            }}
            className="inline-flex min-h-11 items-center rounded-lg border border-glow/30 px-4 text-sm font-medium text-glow transition hover:border-glow/50 hover:bg-glow/10 focus-visible:ring-2 focus-visible:ring-glow/40 focus-visible:outline-none"
          >
            Import another file
          </button>
        </div>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-white/10 bg-charcoal-900/70 p-5 sm:p-6">
        <h2 className="text-base font-semibold text-ink">1. The sheet</h2>
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <label
            htmlFor={fileId}
            className="flex min-h-28 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-white/20 px-4 py-6 text-center transition hover:border-white/30 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-glow/40"
          >
            <span className="text-sm font-medium text-ink">{reading ? "Reading…" : loaded && loaded.name !== "pasted rows" ? `${loaded.name}: choose another` : "Choose the LOC workbook (or a CSV)"}</span>
            <span className="text-xs text-ink-muted">With a headings row: Model, Stock #, Free Floor Ends and Cost, as the LOC sheet has them; a VIN, Date in or Notes column comes in too.</span>
            <input
              id={fileId}
              type="file"
              accept=".csv,.txt,.tsv,.xlsx,.xlsm,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              disabled={reading || running}
              onChange={(event) => {
                void choose(event.target.files?.[0]);
                event.target.value = "";
              }}
              className="sr-only"
              data-loc-file
            />
          </label>
          <div>
            <label htmlFor="loc-paste" className={labelClass}>
              Or paste the rows from Excel, headings and all
            </label>
            <textarea
              id="loc-paste"
              value={pasted}
              onChange={(event) => setPasted(event.target.value)}
              rows={4}
              spellCheck={false}
              className={`mt-1.5 ${inputBaseClass} h-auto py-3 font-mono text-sm`}
              data-loc-paste
            />
            <button type="button" onClick={readPasted} disabled={!pasted.trim() || running} className={`${secondaryButtonClass} mt-2`}>
              Read the pasted rows
            </button>
          </div>
        </div>
        {readError && (
          <div className="mt-4">
            <Notice tone="trail">{readError}</Notice>
          </div>
        )}
      </section>

      {loaded && plan && (
        <>
          <section className="rounded-xl border border-white/10 bg-charcoal-900/70 p-5 sm:p-6" data-loc-import-columns>
            <h2 className="text-base font-semibold text-ink">2. The columns</h2>
            <div className="mt-4 flex flex-wrap gap-4">
              {loaded.sheets.length > 1 && (
                <div className="min-w-48">
                  <label htmlFor="loc-sheet" className={labelClass}>
                    Sheet
                  </label>
                  <div className="relative mt-1.5">
                    <select id="loc-sheet" value={sheetIndex} onChange={(event) => show(loaded, Number(event.target.value))} className={selectClass}>
                      {loaded.sheets.map((sheet, index) => (
                        <option key={`${sheet.name}-${index}`} value={index}>
                          {sheet.name}
                          {sheet.hidden ? " (hidden)" : ""}
                        </option>
                      ))}
                    </select>
                    <Chevron />
                  </div>
                </div>
              )}
              <div className="min-w-48">
                <label htmlFor="loc-header" className={labelClass}>
                  Headings row
                </label>
                <div className="relative mt-1.5">
                  <select
                    id="loc-header"
                    value={headerRow}
                    onChange={(event) => {
                      const at = Number(event.target.value);
                      setHeaderRow(at);
                      setMapping(locColumns(rows[at] ?? []));
                    }}
                    className={selectClass}
                  >
                    {rows.slice(0, 10).map((row, index) => (
                      <option key={index} value={index}>
                        Row {index + 1}: {row.filter(Boolean).slice(0, 4).join(", ").slice(0, 60) || "(blank)"}
                      </option>
                    ))}
                  </select>
                  <Chevron />
                </div>
              </div>
              <div className="min-w-56">
                <label htmlFor="loc-section" className={labelClass}>
                  Units above any WE OWN or LOC mark
                </label>
                <div className="relative mt-1.5">
                  <select id="loc-section" value={section} onChange={(event) => setSection(event.target.value === "owned" ? "owned" : "loc")} className={selectClass} data-loc-import-section>
                    <option value="loc">Go on the LOC (a lender&apos;s list is all on it)</option>
                    <option value="owned">Are ours</option>
                  </select>
                  <Chevron />
                </div>
              </div>
            </div>
            <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {columns.map((column, index) => (
                <div key={index} className="rounded-lg border border-white/10 p-3">
                  <label htmlFor={`loc-column-${index}`} className="block text-sm font-medium text-ink">
                    {column.label}
                  </label>
                  <p className="mt-0.5 truncate text-xs text-ink-muted">{column.examples.join(" · ") || "Nothing under it"}</p>
                  <div className="relative mt-2">
                    <select
                      id={`loc-column-${index}`}
                      value={mapping[index] ?? ""}
                      onChange={(event) => {
                        const value = event.target.value as LocImportField | "";
                        setMapping((old) => {
                          const next = [...old];
                          while (next.length <= index) next.push(null);
                          next[index] = value || null;
                          return next;
                        });
                      }}
                      className={selectClass}
                      data-loc-column={index}
                    >
                      <option value="">Leave out</option>
                      {LOC_IMPORT_FIELDS.map((field) => (
                        <option key={field} value={field}>
                          {LOC_IMPORT_LABELS[field]}
                        </option>
                      ))}
                    </select>
                    <Chevron />
                  </div>
                  {mapping[index] && mapping.indexOf(mapping[index]) !== index && <p className="mt-1 text-xs text-trail">Another column has this already: only the first is read.</p>}
                </div>
              ))}
            </div>
          </section>

          <section className="space-y-4 rounded-xl border border-white/10 bg-charcoal-900/70 p-5 sm:p-6" data-loc-import-preview>
            <h2 className="text-base font-semibold text-ink">3. What comes in</h2>
            {!ready ? (
              <Notice tone="trail">Pick the Model and Cost columns: a unit needs both.</Notice>
            ) : (
              <>
                <p className="text-sm text-ink-muted">On this sheet:</p>
                <dl className="grid gap-4 sm:grid-cols-3">
                  {(["owned", "loc"] as const).map((each) => (
                    <div key={each}>
                      <dt className="text-xs text-ink-muted">{LOC_SECTION_LABELS[each]}</dt>
                      <dd className="mt-1 font-mono text-lg text-ink tabular-nums" data-loc-import-total={each}>
                        {formatMoney(plan.sections[each].cost)}
                      </dd>
                      <dd className="text-xs text-ink-muted">{plural(plan.sections[each].units, "unit", "units")}</dd>
                    </div>
                  ))}
                  <div>
                    <dt className="text-xs text-ink-muted">Grand total</dt>
                    <dd className="mt-1 font-mono text-lg text-ink tabular-nums">{formatMoney(plan.sections.owned.cost + plan.sections.loc.cost)}</dd>
                    <dd className="text-xs text-ink-muted">{plural(plan.units.length, "unit", "units")}</dd>
                  </div>
                </dl>
                {balance ? (
                  <ul className="list-disc space-y-0.5 pl-5 text-sm text-ink" data-loc-import-check>
                    <li data-fate="new">
                      New, to add: {plural(balance.counts.new, "unit", "units")}
                      {fresh.length > 0 && ` (${formatMoney(fresh.reduce((sum, unit) => sum + unit.cost, 0))})`}
                    </li>
                    {balance.counts.already > 0 && (
                      <li data-fate="already" className="text-ink-muted">
                        On the tab already, left as {balance.counts.already === 1 ? "it is" : "they are"}: {plural(balance.counts.already, "unit", "units")}
                      </li>
                    )}
                    {balance.counts.sold > 0 && (
                      <li data-fate="sold" className="text-trail">
                        Sold already on the tab, left out: {plural(balance.counts.sold, "unit", "units")}
                      </li>
                    )}
                  </ul>
                ) : (
                  plan.units.length > 0 && (
                    <p className="text-sm text-ink-muted" role="status">
                      {checking ? "Checking what's on the LOC already…" : currentCheck && "error" in currentCheck ? `${currentCheck.error} Importing still leaves what's on the LOC as it is.` : ""}
                    </p>
                  )
                )}
                {matchRun && (
                  <div data-loc-match-result={matchRun.state}>
                    <Notice tone={matchRun.state === "stopped" ? "trail" : "glow"}>
                      {matchRun.state === "running"
                        ? `Making the tab match this sheet… ${matchRun.sent.toLocaleString("en-US")} of ${matchRun.total.toLocaleString("en-US")}`
                        : `${matchRun.state === "stopped" ? `Stopped: ${matchRun.error} ` : ""}Made ${plural(matchRun.made, "change", "changes")} to the LOC tab${
                            matchRun.skipped > 0
                              ? `; ${plural(matchRun.skipped, "unit", "units")} had changed since the check and ${matchRun.skipped === 1 ? "was" : "were"} left as ${matchRun.skipped === 1 ? "it was" : "they were"}`
                              : ""
                          }. The tab's checked again below, as it stands now.`}
                    </Notice>
                  </div>
                )}
                {balance && <Balance balance={balance} />}
                {match && (
                  <MatchTab
                    match={match}
                    flipped={flipped}
                    onFlip={(id) =>
                      setFlipped((old) => {
                        const next = new Set(old);
                        if (!next.delete(id)) next.add(id);
                        return next;
                      })
                    }
                    onMake={(changes) => void makeMatch(changes)}
                    busy={running || matching}
                  />
                )}
                {plan.units.length > 0 && (
                  <div className="-mx-5 overflow-x-auto border-y border-white/10 sm:-mx-6">
                    <table className="w-full min-w-[40rem] text-sm">
                      <thead>
                        <tr className="border-b border-white/10 text-left text-xs text-ink-muted">
                          <th scope="col" className="py-2 pr-3 pl-5 font-medium sm:pl-6">
                            Row
                          </th>
                          <th scope="col" className="px-3 py-2 font-medium">
                            Unit
                          </th>
                          <th scope="col" className="px-3 py-2 font-medium">
                            Free Floor Ends
                          </th>
                          <th scope="col" className="px-3 py-2 text-right font-medium">
                            Cost
                          </th>
                          <th scope="col" className="px-3 py-2 font-medium">
                            Goes
                          </th>
                          {balance && (
                            <th scope="col" className="py-2 pr-5 pl-3 font-medium sm:pr-6">
                              What happens
                            </th>
                          )}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/10">
                        {preview.map((unit) => (
                          <tr key={unit.row}>
                            <td className="py-2 pr-3 pl-5 font-mono text-xs text-ink-muted sm:pl-6">{unit.row}</td>
                            <td className="px-3 py-2 text-ink">{importedLabel(unit)}</td>
                            <td className="px-3 py-2 text-ink">{formatDay(unit.freeFloorEnds)}</td>
                            <td className="px-3 py-2 text-right font-mono text-ink tabular-nums">{formatMoney(unit.cost)}</td>
                            <td className="px-3 py-2 text-ink-muted">{unit.onLoc ? LOC_SECTION_LABELS.loc : LOC_SECTION_LABELS.owned}</td>
                            {balance && (
                              <td className="py-2 pr-5 pl-3 sm:pr-6">
                                <Badge tone={FATE_TONES[balance.fates.get(unit)?.fate ?? "new"]}>{LOC_FATE_LABELS[balance.fates.get(unit)?.fate ?? "new"]}</Badge>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {plan.units.length > 12 && <p className="text-xs text-ink-muted">And {plural(plan.units.length - 12, "more unit", "more units")}.</p>}
                <Notes notes={notes} />
                <p className="text-sm text-ink-muted">
                  Importing adds only what&apos;s new: a unit the tab has already (by its stock #, with or without its leading zeros, its VIN, or the stock # its VIN gives) is
                  left as it is, and one it&apos;s sold isn&apos;t brought back, so importing the same sheet again adds nothing.
                </p>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={start}
                    disabled={running || matching || checking || plan.units.length === 0 || (balance !== null && fresh.length === 0)}
                    className={`${primaryLinkClass} disabled:opacity-60`}
                    data-loc-import-start
                  >
                    {running && run
                      ? `Importing… ${run.sent.toLocaleString("en-US")} of ${run.total.toLocaleString("en-US")}`
                      : checking
                        ? "Checking the LOC…"
                        : balance
                          ? fresh.length === 0
                            ? "Nothing new to import"
                            : `Import ${plural(fresh.length, "new unit", "new units")}`
                          : `Import ${plural(plan.units.length, "unit", "units")}`}
                  </button>
                  {running && run && <progress value={run.sent} max={run.total} className="h-2 w-48 accent-glow" aria-label="Import progress" />}
                </div>
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}
