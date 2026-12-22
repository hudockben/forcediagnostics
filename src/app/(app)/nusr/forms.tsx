"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";

import { Notice } from "@/components/app/ui";
import { inputBaseClass, inputClass, labelClass, primaryButtonClass, primaryLinkClass, secondaryButtonClass } from "@/components/hud";
import { TRADE_IN_KEYS, TRADE_IN_LABELS, checkTradeIn, stockFromVin, type TradeInKey } from "@/lib/loc-rules";
import type { BuyerChoice, SaleCustomer, VinDecode } from "@/lib/nusr";
import {
  CATEGORIES,
  SALE_LABELS,
  SALE_LIMITS,
  UNIT_TYPES,
  UNIT_TYPE_LABELS,
  blankSaleValues,
  cleanVin,
  earlierSale,
  formatDay,
  formatMoney,
  formatPct,
  guessCategory,
  guessUnitType,
  moneyInput,
  parseCondition,
  parseMoney,
  readSaleValues,
  saleFigures,
  saleFlags,
  type MoneyField,
  type SaleValues,
  type UnitType,
} from "@/lib/nusr-rules";
import type { CustomerChoice } from "@/lib/sticker-log";
import {
  MAX_STICKER_LENGTH,
  PICK_PLATE_CLASS,
  PLATE_CLASSES,
  SALE_STICKER_KEYS,
  SALE_STICKER_LABELS,
  STICKER_NEEDS_CUSTOMER,
  checkSaleStickers,
  entryLabel,
  normalizeSticker,
  saleStickerBox,
  type EntryKind,
  type PlateClass,
  type SaleStickerKey,
} from "@/lib/sticker-log-rules";
import { useFormAction } from "@/lib/use-form-action";

import { customerForSaleAction, decodeVinAction, markPaidAction, removeSaleAction, saveSaleAction, searchSaleCustomersAction, type SaleFormState } from "./actions";

// NUSR's forms: a sale (new or being corrected), removing one, the log's
// filters, and the wide page and print button the log and printout use.

const hintClass = "mt-1 text-xs leading-5 text-ink-muted";
const sectionClass = "rounded-xl border border-white/10 bg-charcoal-900/70 p-5 sm:p-6";
const legendClass = "float-left mb-4 w-full text-base font-semibold text-ink";

// The live region is always on the page and only its message changes, which
// screen readers announce far more reliably than a region that appears.
function Feedback({ state }: { state: SaleFormState }) {
  return (
    <div role="status" aria-live="polite" className="empty:my-0">
      {state.error ? (
        <Notice tone="trail" live={false}>
          {state.error}
        </Notice>
      ) : state.success ? (
        <Notice live={false}>{state.success}</Notice>
      ) : null}
    </div>
  );
}

// The page takes the screen's width while it's shown (data-wide-page; see
// the app layout), for the log's many columns. Next keeps a page mounted
// but hidden after a navigation and runs its layout effects' cleanups then,
// so the marker comes off and the page now on screen isn't stretched.
export function WidePage({ children, className = "" }: { children: ReactNode; className?: string }) {
  const element = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const page = element.current;
    page?.setAttribute("data-wide-page", "");
    return () => page?.removeAttribute("data-wide-page");
  }, []);
  return (
    <div ref={element} className={className}>
      {children}
    </div>
  );
}

// "Saved.", after a sale's changes are saved: the page comes back fresh, so
// it takes the focus the Save button had. It goes as soon as the sale is
// sent again, so it never sits over a later save's problem.
export function SavedNotice() {
  const element = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(true);
  useEffect(() => {
    element.current?.focus();
    const form = document.querySelector("[data-nusr-sale-form]");
    const hide = () => setShown(false);
    form?.addEventListener("submit", hide);
    return () => form?.removeEventListener("submit", hide);
  }, []);
  if (!shown) return null;
  return (
    <div ref={element} tabIndex={-1} className="outline-none" data-nusr-saved>
      <Notice>Saved.</Notice>
    </div>
  );
}

const noSubscription = () => () => {};

// Download Excel, for the log as filtered (its search, "?year=2025…"), with
// the day in the file's name and its "Downloaded" line in the viewer's own
// time zone, which only the browser knows.
export function ExcelLink({ search, className }: { search: string; className: string }) {
  const timeZone = useSyncExternalStore(
    noSubscription,
    () => Intl.DateTimeFormat().resolvedOptions().timeZone,
    () => "",
  );
  const params = new URLSearchParams(search);
  if (timeZone) params.set("tz", timeZone);
  const query = params.toString();
  return (
    <a href={`/nusr/export${query ? `?${query}` : ""}`} className={className} data-nusr-export>
      Download Excel
    </a>
  );
}

// --- Paid off together ----------------------------------------------------------------

// The Not paid off list's units, ticked, marked paid off together: one
// floorplan payment pays off several, so its Date Paid and COMS # are
// typed once. The tick boxes are in the table (their form attribute is
// formId); the server checks each again.
const tickBoxes = (formId: string) => [...document.querySelectorAll<HTMLInputElement>(`input[name="ids"][form="${formId}"]`)];

export function MarkPaidForm({ formId, back, today, comsNumbers }: { formId: string; back: string; today: string; comsNumbers: string[] }) {
  const { state, pending, formProps } = useFormAction<SaleFormState>(markPaidAction, {});
  const [ticked, setTicked] = useState(0);
  const [boxCount, setBoxCount] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    const count = () => {
      const boxes = tickBoxes(formId);
      setTicked(boxes.filter((box) => box.checked).length);
      setBoxCount(boxes.length);
    };
    count();
    document.addEventListener("change", count);
    return () => document.removeEventListener("change", count);
  }, [formId]);
  const [seen, setSeen] = useState(state);
  if (seen !== state) {
    setSeen(state);
    setProblem(null);
  }
  const all = ticked > 0 && ticked === boxCount;
  return (
    <form
      id={formId}
      {...formProps}
      onSubmit={(event) => {
        event.preventDefault();
        if (pending) return;
        if (ticked === 0) {
          setProblem("Tick the units the payment paid off.");
          return;
        }
        formProps.onSubmit(event);
      }}
      className="mt-4 rounded-xl border border-glow/30 bg-glow/5 p-4"
      data-nusr-mark-paid
    >
      <input type="hidden" name="back" value={back} />
      <p className="text-sm text-ink">Paid off together: tick the units one payment paid off, then enter its date and COMS # once.</p>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <div>
          <label htmlFor={`${formId}-paidOn`} className={labelClass}>
            {SALE_LABELS.paidOn}
          </label>
          <input id={`${formId}-paidOn`} type="date" name="paidOn" defaultValue={today} required className={`${inputClass} w-44`} />
        </div>
        <div>
          <label htmlFor={`${formId}-coms`} className={labelClass}>
            {SALE_LABELS.comsNumber}
          </label>
          <input id={`${formId}-coms`} name="comsNumber" list={`${formId}-coms-list`} maxLength={SALE_LIMITS.comsNumber} autoComplete="off" spellCheck={false} className={`${inputClass} w-44`} />
          <datalist id={`${formId}-coms-list`}>
            {comsNumbers.map((number) => (
              <option key={number} value={number} />
            ))}
          </datalist>
        </div>
        <button type="submit" aria-disabled={pending || ticked === 0} className={`${primaryLinkClass} aria-disabled:opacity-60`} data-nusr-mark-paid-submit>
          {pending ? "Marking…" : ticked === 0 ? "Mark paid off" : `Mark ${ticked} paid off`}
        </button>
        <button
          type="button"
          onClick={() => {
            const boxes = tickBoxes(formId);
            for (const box of boxes) box.checked = !all;
            setTicked(all ? 0 : boxes.length);
          }}
          className="min-h-11 rounded-lg px-3 text-sm font-medium text-glow/90 hover:text-glow hover:underline focus-visible:ring-2 focus-visible:ring-glow/40 focus-visible:outline-none"
        >
          {all ? "Untick all" : "Tick all on this page"}
        </button>
      </div>
      <div className="mt-3">
        <Feedback state={problem ? { error: problem } : state} />
      </div>
    </form>
  );
}

// --- The log's filters ---------------------------------------------------------------

type FilterOption = { value: string; label: string };

// A select that narrows the log as soon as it's changed; the other filters
// and the search stay. Rebates' Saved rebates uses it too, at its own path,
// and without the page going back to the top (it's under New invoices).
export function LogFilter({
  name,
  label,
  value,
  options,
  search,
  path = "/nusr",
  scroll = true,
}: {
  name: string;
  label: string;
  value: string;
  options: FilterOption[];
  search: string;
  path?: string;
  scroll?: boolean;
}) {
  const router = useRouter();
  const id = useId();
  // What was picked shows at once, while the log loads it; the page's own
  // value takes over whenever the page changes (another filter picked
  // straight after can replace this one's navigation, leaving the page
  // as it was).
  const [shown, setShown] = useState(value);
  const page = `${search}|${value}`;
  const [seen, setSeen] = useState(page);
  if (seen !== page) {
    setSeen(page);
    setShown(value);
  }
  const [loading, startLoading] = useTransition();
  return (
    <div className="relative min-w-36 flex-1 sm:flex-none">
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <select
        id={id}
        value={shown}
        aria-busy={loading}
        onChange={(event) => {
          const params = new URLSearchParams(search);
          if (event.target.value) params.set(name, event.target.value);
          else params.delete(name);
          // A month only means something within a year.
          if (name === "year") params.delete("month");
          params.delete("page");
          const next = params.toString();
          setShown(event.target.value);
          startLoading(() => router.push(`${path}${next ? `?${next}` : ""}`, { scroll }));
        }}
        className={`${inputBaseClass} h-11 appearance-none pr-9 text-sm transition-opacity ${loading ? "opacity-60" : ""}`}
        data-nusr-filter={name}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <svg
        aria-hidden
        viewBox="0 0 20 20"
        className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 fill-none stroke-ink-muted"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="m5 8 5 5 5-5" />
      </svg>
    </div>
  );
}

// --- Picking the customer -----------------------------------------------------------

// A customer on file, or someone the NUSR has sold to before who isn't
// (an import brings years of them), found by name or phone number as it's
// typed (arrow keys and Enter, or a tap). Someone new is simply typed into
// the boxes below.
function CustomerSearch({ onPick, inputRef }: { onPick: (choice: BuyerChoice) => void; inputRef: RefObject<HTMLInputElement | null> }) {
  const id = useId();
  const listId = `${id}-list`;
  const [text, setText] = useState("");
  const [found, setFound] = useState<{ query: string; items: BuyerChoice[] }>({ query: "", items: [] });
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const query = text.trim();

  useEffect(() => {
    if (query.length < 2) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const items = await searchSaleCustomersAction(query).catch(() => []);
      if (!cancelled) setFound({ query, items });
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  const looking = query.length >= 2 && found.query !== query;
  const items = found.query === query ? found.items : [];
  const showing = open && items.length > 0;
  const choose = (choice: BuyerChoice) => {
    onPick(choice);
    setText("");
    setOpen(false);
  };

  return (
    <div className="relative">
      <label htmlFor={id} className={labelClass}>
        Find a customer
      </label>
      <input
        ref={inputRef}
        id={id}
        type="text"
        role="combobox"
        aria-expanded={showing}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showing ? `${id}-option-${active}` : undefined}
        aria-describedby={`${id}-hint`}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          setActive(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (looking || showing)) event.preventDefault();
          if (!showing) return;
          if (event.key === "ArrowDown") setActive((at) => Math.min(at + 1, items.length - 1));
          else if (event.key === "ArrowUp") setActive((at) => Math.max(at - 1, 0));
          else if (event.key === "Enter") choose(items[Math.min(active, items.length - 1)]);
          else if (event.key === "Escape") setOpen(false);
          else return;
          event.preventDefault();
        }}
        placeholder="Name or phone"
        autoComplete="off"
        spellCheck={false}
        maxLength={120}
        className={inputClass}
        data-nusr-customer-search
      />
      <p id={`${id}-hint`} className={hintClass} aria-live="polite">
        {open && looking
          ? "Looking…"
          : open && query.length >= 2 && items.length === 0
            ? "Not on file or in the NUSR: type their details below."
            : "On file or bought from us before: picking one fills in their name, phone and address."}
      </p>
      {showing && (
        <ul
          id={listId}
          role="listbox"
          aria-label="Customers"
          className="absolute z-30 mt-1 max-h-80 w-full overflow-y-auto rounded-lg border border-white/10 bg-charcoal-900 shadow-xl shadow-black/50"
          // Keeps focus in the box while an option is tapped.
          onMouseDown={(event) => event.preventDefault()}
        >
          {items.map((choice, index) => (
            <li
              key={choice.id}
              id={`${id}-option-${index}`}
              role="option"
              aria-selected={index === active}
              onClick={() => choose(choice)}
              onMouseEnter={() => setActive(index)}
              className={`flex min-h-12 cursor-pointer flex-col justify-center px-3.5 py-2 text-sm ${index === active ? "bg-white/5" : ""}`}
            >
              <span className="text-ink">{choice.name}</span>
              <span className="text-xs text-ink-muted">{[choice.kind === "customer" ? "On file" : "In the NUSR", choice.detail].filter(Boolean).join(" · ")}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// --- The sale ----------------------------------------------------------------------------

// What's wrong in each box (the sale's, its trade-in's, its sticker's or its plate's), as
// the form reads it or as the server said: shown under the box, and tied
// to it for screen readers.
type BoxKey = keyof SaleValues | TradeInKey | SaleStickerKey;
const ProblemsContext = createContext<Partial<Record<BoxKey, string>>>({});

// The days between two days ("2026-10-01"), whichever comes first; NaN for
// a day that isn't one.
const daysBetween = (from: string, to: string) => Math.abs(Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;

function Field({
  name,
  label,
  values,
  set,
  hint,
  list,
  wide = false,
  ...props
}: {
  name: keyof SaleValues;
  label?: string;
  values: SaleValues;
  set: (name: keyof SaleValues, value: string) => void;
  hint?: ReactNode;
  list?: string;
  wide?: boolean;
} & Omit<InputHTMLAttributes<HTMLInputElement>, "name" | "value" | "onChange" | "list">) {
  const id = `sale-${name}`;
  const problem = useContext(ProblemsContext)[name];
  const shownHint = problem ? <span className="text-trail">{problem}</span> : hint;
  return (
    <div className={wide ? "sm:col-span-2" : undefined}>
      <label htmlFor={id} className={labelClass}>
        {label ?? SALE_LABELS[name]}
      </label>
      <input
        id={id}
        name={name}
        value={values[name]}
        onChange={(event) => set(name, event.target.value)}
        list={list}
        autoComplete="off"
        className={inputClass}
        aria-describedby={shownHint ? `${id}-hint` : undefined}
        aria-invalid={problem ? true : undefined}
        {...props}
      />
      {shownHint && (
        <p id={`${id}-hint`} className={hintClass}>
          {shownHint}
        </p>
      )}
    </div>
  );
}

// An amount box: what's typed can be a sum ("1250+89.99"), as the
// spreadsheet's cells were, and says what it comes to.
// Amounts that do go below zero (a rebate taken back, a chargeback) get a
// phone's whole keyboard: its decimal pad, quicker for the rest, has no -.
const SIGNED: readonly MoneyField[] = ["rebate", "bonusAdjustment"];

function MoneyField({ name, values, set }: { name: MoneyField; values: SaleValues; set: (name: keyof SaleValues, value: string) => void }) {
  const parsed = parseMoney(values[name]);
  const isSum = !("error" in parsed) && parsed.cents !== null && /\d\s*[+-]/.test(values[name]);
  return (
    <Field
      name={name}
      values={values}
      set={set}
      inputMode={SIGNED.includes(name) ? "text" : "decimal"}
      spellCheck={false}
      autoCapitalize="off"
      className={`${inputClass} text-right tabular-nums`}
      hint={isSum && "cents" in parsed ? `= ${formatMoney(parsed.cents)}` : undefined}
      data-nusr-money={name}
    />
  );
}

// --- The trade-in ----------------------------------------------------------------------

type TradeValues = Record<TradeInKey, string>;
const blankTrade = () => Object.fromEntries(TRADE_IN_KEYS.map((key) => [key, ""])) as TradeValues;

// A trade-in's box, as Field is for the sale's (an amount box says what a
// sum comes to).
function TradeField({
  name,
  values,
  set,
  hint,
  wide = false,
  money = false,
  ...props
}: {
  name: TradeInKey;
  values: TradeValues;
  set: (name: TradeInKey, value: string) => void;
  hint?: ReactNode;
  wide?: boolean;
  money?: boolean;
} & Omit<InputHTMLAttributes<HTMLInputElement>, "name" | "value" | "onChange">) {
  const id = `sale-${name}`;
  const problem = useContext(ProblemsContext)[name];
  const parsed = money ? parseMoney(values[name]) : null;
  const sum = parsed && !("error" in parsed) && parsed.cents !== null && /\d\s*[+-]/.test(values[name]) ? `= ${formatMoney(parsed.cents)}` : null;
  const shownHint = problem ? <span className="text-trail">{problem}</span> : (sum ?? hint);
  return (
    <div className={wide ? "sm:col-span-2" : undefined}>
      <label htmlFor={id} className={labelClass}>
        {TRADE_IN_LABELS[name]}
      </label>
      <input
        id={id}
        name={name}
        value={values[name]}
        onChange={(event) => set(name, event.target.value)}
        autoComplete="off"
        className={money ? `${inputClass} text-right tabular-nums` : inputClass}
        aria-describedby={shownHint ? `${id}-hint` : undefined}
        aria-invalid={problem ? true : undefined}
        {...(money ? { inputMode: "decimal" as const, spellCheck: false, autoCapitalize: "off" } : {})}
        {...props}
      />
      {shownHint && (
        <p id={`${id}-hint`} className={hintClass}>
          {shownHint}
        </p>
      )}
    </div>
  );
}

// What a trade-in's VIN says: on the LOC already, sold by the shop before,
// on a customer's record, or in the model list.
function tradeVinHint(decode: VinDecode): ReactNode {
  return (
    <>
      {decode.onLoc ? (
        <span className="text-trail" data-nusr-trade-on-loc>
          On the LOC already{decode.onLoc.stockNumber ? ` as stock # ${decode.onLoc.stockNumber}` : ""} ({decode.onLoc.label}): check it isn&apos;t there twice.{" "}
        </span>
      ) : null}
      {decode.sold ? `Sold ${decode.sold.condition === "new" ? "new" : "used"} ${formatDay(decode.sold.soldOn)} to ${decode.sold.customerName}. ` : ""}
      {decode.onFile ? `On file: ${decode.onFile.label}, of ${decode.onFile.customerName}. ` : ""}
      {!decode.sold && !decode.onFile && decode.model ? `Model list: ${[decode.year, decode.model].filter(Boolean).join(" ")}. ` : ""}
      {!decode.checkDigitOk ? "Its check digit doesn't match: a character may be off." : ""}
    </>
  );
}

export type SaleTradeIn = { id: string; label: string; stockNumber: string | null; cost: number };

// The unit a customer trades in on the deal. It goes on the LOC tab as a
// unit we own, at its value, tied to the sale; it's kept apart from the
// sale, so the sale's figures, profit and bonuses don't change for it. A
// sale being corrected lists the trade-ins it brought in (each corrected on
// the LOC) and can take another.
function TradeInSection({
  existing,
  trading,
  onStart,
  onStop,
  values,
  set,
  decode,
  stockFromVin,
  theirVehicles,
  onPickVehicle,
}: {
  existing: SaleTradeIn[];
  trading: boolean;
  onStart: () => void;
  onStop: () => void;
  values: TradeValues;
  set: (name: TradeInKey, value: string) => void;
  decode: VinDecode | null;
  // The stock # shown is the one its VIN gives.
  stockFromVin: boolean;
  theirVehicles: SaleCustomer["vehicles"];
  onPickVehicle: (vehicle: SaleCustomer["vehicles"][number]) => void;
}) {
  const startClass =
    "inline-flex min-h-11 items-center rounded-lg border border-glow/30 px-4 text-sm font-medium text-glow transition hover:border-glow/50 hover:bg-glow/10 focus-visible:ring-2 focus-visible:ring-glow/40 focus-visible:outline-none";
  return (
    <fieldset className={sectionClass} data-nusr-trade-in>
      <legend className={legendClass}>Trade-in</legend>
      <div className="clear-both space-y-4">
        {existing.length > 0 && (
          <ul className="space-y-1 text-sm" data-nusr-trade-ins>
            {existing.map((unit) => (
              <li key={unit.id} className="text-ink">
                Traded in on this sale:{" "}
                <Link href={`/loc/${unit.id}`} className="font-medium text-glow/90 hover:text-glow hover:underline">
                  {unit.label}
                </Link>
                <span className="text-ink-muted">
                  {unit.stockNumber ? ` · Stock # ${unit.stockNumber}` : ""} · {formatMoney(unit.cost)} on the LOC
                </span>
              </li>
            ))}
          </ul>
        )}
        {trading ? (
          <>
            {theirVehicles.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-ink-muted">Theirs:</span>
                {theirVehicles.map((vehicle) => (
                  <button
                    key={vehicle.id}
                    type="button"
                    onClick={() => onPickVehicle(vehicle)}
                    className="min-h-11 rounded-lg border border-white/10 px-3 text-left text-ink transition hover:border-glow/40 hover:bg-glow/5 focus-visible:ring-2 focus-visible:ring-glow/40 focus-visible:outline-none"
                  >
                    Trade in the {vehicle.label}
                  </button>
                ))}
              </div>
            )}
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              <TradeField
                name="tradeVin"
                values={values}
                set={set}
                wide
                maxLength={36}
                spellCheck={false}
                autoCapitalize="characters"
                className={`${inputClass} font-mono tracking-wide uppercase`}
                hint={decode ? tradeVinHint(decode) : "A whole VIN fills in the year, model and stock #."}
              />
              <TradeField name="tradeYear" values={values} set={set} inputMode="numeric" maxLength={4} />
              <TradeField name="tradeModel" values={values} set={set} maxLength={120} wide />
              <TradeField
                name="tradeStockNumber"
                values={values}
                set={set}
                maxLength={20}
                spellCheck={false}
                autoCapitalize="characters"
                className={`${inputClass} font-mono`}
                hint={stockFromVin ? "From the VIN's last digits." : "As you number trade-ins."}
              />
              <TradeField name="tradeValue" values={values} set={set} money hint="What it goes on the LOC at." />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="max-w-xl text-xs leading-5 text-ink-muted">
                It goes on the LOC as a unit we own, at this value. It&apos;s kept apart from the sale: the profit and bonuses don&apos;t change for it.
              </p>
              <button
                type="button"
                onClick={onStop}
                className="min-h-11 rounded-lg px-3 text-sm font-medium text-ink-muted hover:text-ink hover:underline focus-visible:ring-2 focus-visible:ring-glow/40 focus-visible:outline-none"
              >
                No trade-in
              </button>
            </div>
          </>
        ) : (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <button type="button" onClick={onStart} className={startClass} data-nusr-add-trade-in>
              {existing.length > 0 ? "Add another trade-in" : "The customer is trading in a unit"}
            </button>
            <p className="text-xs leading-5 text-ink-muted">It goes on the LOC; the sale&apos;s profit and bonuses don&apos;t change.</p>
          </div>
        )}
      </div>
    </fieldset>
  );
}

// --- The sticker and the plate --------------------------------------------------------

type StickerValues = Record<SaleStickerKey, string>;
const blankSticker = (): StickerValues => ({ stickerNumber: "", plateNumber: "", plateClass: "" });

export type SaleFormSticker = { id: string; plateClass: PlateClass | null; stickerNumber: string };

const STICKER_BOXES = {
  sticker: { numberKey: "stickerNumber", kinds: ["sticker"] },
  plate: { numberKey: "plateNumber", kinds: ["1", "2"] },
} as const satisfies Record<string, { numberKey: SaleStickerKey; kinds: readonly EntryKind[] }>;

// The sticker or the plate handed out with the unit (often both: each has a
// box of its own, a plate's with its class). When the sale's saved each
// goes on the Sticker & Plate log for the customer, tied to the sale (one
// on hand is handed out). The next on hand is offered (under Plate #, the
// next of each class), number and class at a tap. A sale being corrected lists the ones of the box's kind
// logged with it, and can take one (forgotten when it was logged, say).
function StickerField({
  box,
  values,
  set,
  nextOnHand,
  logged,
  customerName,
  onFile,
}: {
  box: keyof typeof STICKER_BOXES;
  values: StickerValues;
  set: (name: SaleStickerKey, value: string) => void;
  nextOnHand: Partial<Record<EntryKind, string>>;
  logged: SaleFormSticker[];
  // Whom it's logged for: on file, or being added (onFile).
  customerName: string;
  onFile: boolean;
}) {
  const { numberKey, kinds } = STICKER_BOXES[box];
  const problems = useContext(ProblemsContext);
  const problem = problems[numberKey] ?? (box === "plate" ? problems.plateClass : undefined);
  const typed = normalizeSticker(values[numberKey]) !== "";
  const withSale = logged.filter((entry) => (entry.plateClass === null) === (box === "sticker"));
  // Offered while the sale has none of the kind yet: one typed is still logged.
  const offers =
    withSale.length > 0
      ? []
      : kinds.flatMap((kind) => {
          const number = nextOnHand[kind];
          return number ? [{ kind, number }] : [];
        });
  const id = `sale-${numberKey}`;
  const hintId = `${id}-hint`;
  const number = (
    <input
      id={id}
      name={numberKey}
      value={values[numberKey]}
      onChange={(event) => set(numberKey, event.target.value)}
      maxLength={MAX_STICKER_LENGTH + 4}
      autoComplete="off"
      autoCapitalize="characters"
      spellCheck={false}
      className={`${inputBaseClass} font-mono tracking-wide uppercase`}
      aria-describedby={hintId}
      aria-invalid={problems[numberKey] ? true : undefined}
      {...(box === "sticker" ? { "data-nusr-sticker": "" } : { "data-nusr-plate": "" })}
    />
  );
  return (
    <div>
      <label htmlFor={id} className={labelClass}>
        {SALE_STICKER_LABELS[numberKey]}
      </label>
      {box === "sticker" ? (
        <div className="mt-1.5">{number}</div>
      ) : (
        <div className="mt-1.5 grid grid-cols-[minmax(0,1fr)_minmax(0,7.5rem)] gap-2">
          {number}
          <select
            id="sale-plateClass"
            name="plateClass"
            value={values.plateClass}
            onChange={(event) => set("plateClass", event.target.value)}
            aria-label="The plate's class"
            aria-describedby={hintId}
            aria-invalid={problems.plateClass ? true : undefined}
            className={`${inputBaseClass} appearance-none text-sm ${values.plateClass ? "" : "text-ink-muted"}`}
            data-nusr-plate-class
          >
            <option value="">{SALE_STICKER_LABELS.plateClass}</option>
            {PLATE_CLASSES.map((plateClass) => (
              <option key={plateClass} value={plateClass}>
                Class {plateClass}
              </option>
            ))}
          </select>
        </div>
      )}
      <div id={hintId} className={hintClass}>
        {withSale.length > 0 && (
          <p data-nusr-stickers={box}>
            With this sale:{" "}
            {withSale.map((entry, index) => (
              <span key={entry.id}>
                {index > 0 && ", "}
                <Link href={`/sticker-plate-log/${entry.id}`} className="font-medium text-glow/90 hover:text-glow hover:underline">
                  {entryLabel(entry.plateClass)} <span className="font-mono">{entry.stickerNumber}</span>
                </Link>
              </span>
            ))}
            .
          </p>
        )}
        {problem ? (
          <p className="text-trail">{problem}</p>
        ) : typed && !onFile ? (
          <p className="text-trail">{STICKER_NEEDS_CUSTOMER}</p>
        ) : typed || offers.length === 0 ? (
          <p>Goes on the Sticker &amp; Plate log for {customerName.trim() || "the customer"}.</p>
        ) : (
          <p className="flex flex-wrap items-center gap-x-3" data-nusr-next-on-hand={box}>
            <span>Next on hand:</span>
            {offers.map(({ kind, number }) => (
              <button
                key={kind}
                type="button"
                onClick={() => {
                  if (kind !== "sticker") set("plateClass", kind);
                  set(numberKey, number);
                  document.getElementById(id)?.focus();
                }}
                className="-mx-1 inline-flex min-h-11 items-center px-1 font-medium whitespace-nowrap text-glow/90 hover:text-glow hover:underline focus-visible:ring-2 focus-visible:ring-glow/40 focus-visible:outline-none"
              >
                {kind !== "sticker" && <>Class {kind}&nbsp;</>}
                <span className="font-mono">{number}</span>
              </button>
            ))}
          </p>
        )}
      </div>
    </div>
  );
}

function Section({ title, children, columns = "sm:grid-cols-2 xl:grid-cols-3" }: { title: string; children: ReactNode; columns?: string }) {
  return (
    <fieldset className={sectionClass}>
      <legend className={legendClass}>{title}</legend>
      <div className={`clear-both grid gap-4 ${columns}`}>{children}</div>
    </fieldset>
  );
}

function Figure({ label, value, strong = false, sub }: { label: string; value: string; strong?: boolean; sub?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5">
      <dt className={strong ? "font-semibold text-ink" : "text-ink-muted"}>{label}</dt>
      <dd className={`text-right tabular-nums ${strong ? "text-base font-semibold text-glow" : "text-ink"}`}>
        {value}
        {sub && <span className="ml-1.5 text-xs text-ink-muted">{sub}</span>}
      </dd>
    </div>
  );
}

export type SaleSuggestionLists = {
  salespeople: string[];
  financeCompanies: string[];
  categories: string[];
  models: string[];
  // The COMS #s entered last, the newest first.
  comsNumbers: string[];
};

export type SaleFormSale = { id: string; values: SaleValues; customer: CustomerChoice | null };

// A sale, new or being corrected. It fills itself in where it can: picking
// a customer on file brings their name, phone and address; a VIN brings
// the year and model from the shop's model list (or the unit's record, if
// it was traded in); the model says the category; New or Used and the
// category say the kind of deal, which sets the holdback (none on a trade
// or trailer). The figures work themselves out as it's typed, the way the
// spreadsheet's formulas did. "Log and start another" keeps the date,
// salesman and rates for the next sale of a busy day.
export function SaleForm({
  sale,
  initialCustomer = null,
  defaults,
  suggestions,
  back = "",
  tradeIns = [],
  stickers = [],
  nextOnHand = {},
}: {
  sale: SaleFormSale | null;
  // The log as it was before the sale was opened ("?year=2025…").
  back?: string;
  // Opened from a customer's record: them, filled in.
  initialCustomer?: { choice: CustomerChoice; details: SaleCustomer } | null;
  defaults: { soldOn: string; holdbackRateBp: number; bonusRateBp: number };
  suggestions: SaleSuggestionLists;
  // The trade-ins the sale being corrected brought in, on the LOC.
  tradeIns?: SaleTradeIn[];
  // The stickers and plates logged with the sale being corrected.
  stickers?: SaleFormSticker[];
  // The next sticker and plate of each kind on hand, to offer.
  nextOnHand?: Partial<Record<EntryKind, string>>;
}) {
  const { state, pending, formProps } = useFormAction<SaleFormState>(saveSaleAction, {});
  const fresh = () => blankSaleValues(defaults);
  const [values, setValues] = useState<SaleValues>(
    () =>
      sale?.values ??
      (initialCustomer
        ? {
            ...fresh(),
            customerName: initialCustomer.details.name,
            customerPhone: initialCustomer.details.phone ?? "",
            customerAddress: initialCustomer.details.address ?? "",
          }
        : fresh()),
  );
  const [customer, setCustomer] = useState<CustomerChoice | null>(sale?.customer ?? initialCustomer?.choice ?? null);
  // A new buyer and the unit are added to Customers when a sale's logged;
  // a correction adds nothing unless it's ticked.
  const [addCustomer, setAddCustomer] = useState(!sale);
  const [addVehicle, setAddVehicle] = useState(!sale);
  // Boxes the person has set themselves, which the form then leaves alone.
  const [touched, setTouched] = useState<Set<keyof SaleValues>>(() => new Set(sale ? (Object.keys(sale.values) as (keyof SaleValues)[]) : []));
  const [decode, setDecode] = useState<VinDecode | null>(null);
  const [message, setMessage] = useState<SaleFormState>({});
  const customerInput = useRef<HTMLInputElement>(null);
  // The customer picked last: their details, when they come, are filled in
  // only if they're still the one picked.
  const picked = useRef<string | null>(null);
  const nextInput = useRef<HTMLInputElement>(null);
  // A save on its way: a second click or Enter doesn't send it again.
  const sending = useRef(false);
  // The box the server said was wrong, until it's changed.
  const [serverProblem, setServerProblem] = useState<{ field: string; error: string } | null>(null);

  const set = (name: keyof SaleValues, value: string) => {
    setValues((old) => ({ ...old, [name]: value }));
    setTouched((old) => (old.has(name) ? old : new Set(old).add(name)));
    setServerProblem((old) => (old?.field === name ? null : old));
  };

  // A trade-in, typed in its own boxes: they're only on the form (and sent)
  // while "The customer is trading in a unit" is open.
  const [trading, setTrading] = useState(false);
  const [trade, setTrade] = useState<TradeValues>(blankTrade);
  const [tradeTouched, setTradeTouched] = useState<Set<TradeInKey>>(() => new Set());
  const [tradeDecode, setTradeDecode] = useState<VinDecode | null>(null);
  // The picked customer's vehicles: one of them is often the trade-in.
  const [theirVehicles, setTheirVehicles] = useState<SaleCustomer["vehicles"]>(initialCustomer?.details.vehicles ?? []);
  const setTradeBox = (name: TradeInKey, value: string) => {
    setTrade((old) => ({ ...old, [name]: value }));
    setTradeTouched((old) => (old.has(name) ? old : new Set(old).add(name)));
    setServerProblem((old) => (old?.field === name ? null : old));
  };
  const clearTrade = () => {
    setTrading(false);
    setTrade(blankTrade());
    setTradeTouched(new Set());
    setTradeDecode(null);
  };

  // The sticker and the plate handed out with the unit: a problem the
  // server or the form found with one of their boxes goes as soon as one's
  // changed.
  const [sticker, setSticker] = useState<StickerValues>(blankSticker);
  const setStickerBox = (name: SaleStickerKey, value: string) => {
    setSticker((old) => ({ ...old, [name]: value }));
    setServerProblem((old) => (old && (SALE_STICKER_KEYS as readonly string[]).includes(old.field) ? null : old));
  };

  // What came back: after logging one with "Log and start another", say so
  // and clear the sale, keeping the day, salesman and rates.
  const [seen, setSeen] = useState(state);
  if (seen !== state) {
    setSeen(state);
    setMessage(state);
    setServerProblem(state.error && state.field ? { field: state.field, error: state.error } : null);
    if (state.another) {
      setValues((old) => ({ ...fresh(), soldOn: old.soldOn, salesperson: old.salesperson, bonusRateBp: old.bonusRateBp }));
      setCustomer(null);
      setTouched(new Set(["soldOn", "salesperson"]));
      setDecode(null);
      setAddCustomer(true);
      setAddVehicle(true);
      clearTrade();
      setTheirVehicles([]);
      // The plate's class stays, as a run of sales is often all one class.
      setSticker((old) => ({ ...blankSticker(), plateClass: old.plateClass }));
    }
  }
  useEffect(() => {
    sending.current = false;
    if (state.another) picked.current = null;
    if (state.another) customerInput.current?.focus();
    else if (state.error && state.field) focusBox(state.field);
  }, [state]);

  // The VIN, once it's a whole one: what it says about the unit.
  const vin = cleanVin(values.vin);
  const wholeVin = "vin" in vin && vin.vin?.length === 17 ? vin.vin : null;
  useEffect(() => {
    if (!wholeVin) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const found = await decodeVinAction(wholeVin, sale?.id ?? "").catch(() => null);
      if (cancelled || !found) return;
      setDecode(found);
      // Filled in only where nothing's been typed: from this unit's own
      // earlier sale, the shop's last of its model, the model list, or a
      // customer's record of it.
      setValues((old) => ({
        ...old,
        unitYear: old.unitYear || String(found.year ?? found.sold?.year ?? found.onFile?.year ?? ""),
        unitModel: old.unitModel || found.sold?.model || found.sameModel?.model || found.model || found.onFile?.model || "",
        category: old.category || found.sold?.category || found.sameModel?.category || found.category || "",
      }));
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [wholeVin, sale?.id]);
  const shownDecode = decode && decode.vin === wholeVin ? decode : null;

  // The trade-in's VIN, once it's a whole one: what it says about the unit
  // (the shop's earlier sale of it, a customer's record of it, the model
  // list), filling in its year and model where nothing's typed.
  const tradeVin = cleanVin(trade.tradeVin);
  const tradeWholeVin = trading && "vin" in tradeVin && tradeVin.vin?.length === 17 ? tradeVin.vin : null;
  useEffect(() => {
    if (!tradeWholeVin) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const found = await decodeVinAction(tradeWholeVin, "").catch(() => null);
      if (cancelled || !found) return;
      setTradeDecode(found);
      setTrade((old) => ({
        ...old,
        tradeYear: old.tradeYear || String(found.year ?? found.sold?.year ?? found.onFile?.year ?? ""),
        tradeModel: old.tradeModel || found.sold?.model || found.onFile?.model || found.model || "",
      }));
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [tradeWholeVin]);
  const shownTradeDecode = tradeDecode && tradeDecode.vin === tradeWholeVin ? tradeDecode : null;
  // Its stock # is the one its VIN gives until one's typed: worked out, not
  // written in, so a VIN typed again takes it back.
  const tradeStockFromVin = !tradeTouched.has("tradeStockNumber") && !trade.tradeStockNumber ? stockFromVin(tradeWholeVin) : null;
  const tradeShown: TradeValues = { ...trade, tradeStockNumber: tradeStockFromVin ?? trade.tradeStockNumber };
  const tradeCheck = trading ? checkTradeIn(tradeShown) : { tradeIn: null };
  const soldBefore = shownDecode?.sold ?? null;
  const earlier = earlierSale(soldBefore, values.soldOn);
  // The prices of the last of this model sold, to use with a click where
  // nothing's typed: they change, so they're offered, not filled in. A
  // rebate only from a sale of the month before (rebates run that long).
  const lastModel = shownDecode?.sameModel ?? null;
  const lastPrices: [MoneyField, number][] = [];
  if (lastModel?.msrp != null) lastPrices.push(["msrp", lastModel.msrp]);
  if (lastModel?.dealerCost != null) lastPrices.push(["dealerCost", lastModel.dealerCost]);
  if (lastModel?.rebate != null && values.soldOn && daysBetween(lastModel.soldOn, values.soldOn) <= 31) lastPrices.push(["rebate", lastModel.rebate]);
  const pricesToUse = lastPrices.filter(([name]) => values[name].trim() === "");

  // What the form works out until the person sets it: Used for a unit sold
  // before (a trade coming back), the category from the model, the kind of
  // deal from New/Used and the category, and the holdback rate from the
  // kind of deal. Worked out, never written in, so a VIN typed again
  // takes it back.
  const condition = touched.has("condition") || earlier !== "trade" ? (parseCondition(values.condition) ?? "new") : "used";
  const category = touched.has("category") || values.category ? values.category : (guessCategory(values.unitModel) ?? "");
  const unitType: UnitType = touched.has("unitType")
    ? (values.unitType as UnitType)
    : guessUnitType({ condition, category: category || null, model: values.unitModel || null });
  const holdbackRate = touched.has("holdbackRateBp") ? values.holdbackRateBp : unitType === "whole_good" ? blankSaleValues(defaults).holdbackRateBp : "0";
  const shown: SaleValues = { ...values, category, unitType, holdbackRateBp: holdbackRate, condition };

  const { sale: amounts, problems } = readSaleValues(shown);
  // A trade-in's box that doesn't read shows as it's typed; one still to
  // fill in (its model, its value) only when the sale's sent.
  const tradeProblem = "error" in tradeCheck && !/^Enter /.test(tradeCheck.error) ? { [tradeCheck.field]: tradeCheck.error } : {};
  // A sticker's or plate's number shows as it's typed; the plate's class,
  // still to pick, only when the sale's sent.
  const stickerCheck = checkSaleStickers(sticker);
  const stickerProblem = "error" in stickerCheck && stickerCheck.error !== PICK_PLATE_CLASS ? { [stickerCheck.field]: stickerCheck.error } : {};
  const boxProblems: Partial<Record<BoxKey, string>> = {
    ...problems,
    ...("error" in vin ? { vin: vin.error } : {}),
    ...tradeProblem,
    ...stickerProblem,
    ...(serverProblem ? { [serverProblem.field]: serverProblem.error } : {}),
  };
  const figures = saleFigures(amounts);
  const flags = saleFlags({ ...amounts, condition, fundingReceivedOn: values.fundingReceivedOn || null, paidOn: values.paidOn || null });

  async function pickCustomer(choice: BuyerChoice) {
    if (choice.kind === "buyer") {
      // Someone the NUSR has sold to before: their latest details, and
      // they're added to Customers unless that's unticked.
      picked.current = null;
      setCustomer(null);
      setTheirVehicles([]);
      setValues((old) => ({ ...old, customerName: choice.name, customerPhone: choice.phone ?? "", customerAddress: choice.address ?? "" }));
      return;
    }
    setCustomer({ id: choice.id, name: choice.name, detail: choice.detail });
    picked.current = choice.id;
    // The search box goes: the focus goes on to the next box, as Enter does.
    requestAnimationFrame(() => document.getElementById("sale-customerName")?.focus());
    const details: SaleCustomer | null = await customerForSaleAction(choice.id).catch(() => null);
    if (picked.current !== choice.id) return;
    setTheirVehicles(details?.vehicles ?? []);
    // Their details as they're on file, blank where they have none; what
    // was typed stays only if they couldn't be loaded.
    setValues((old) => ({
      ...old,
      customerName: details?.name ?? choice.name,
      customerPhone: details ? (details.phone ?? "") : old.customerPhone,
      customerAddress: details ? (details.address ?? "") : old.customerAddress,
    }));
  }

  const onFileOrNew = customer !== null || (addCustomer && values.customerName.trim() !== "");

  return (
    <ProblemsContext.Provider value={boxProblems}>
    <form
      {...formProps}
      onSubmit={(event) => {
        event.preventDefault();
        if (sending.current) return;
        const first = (Object.keys(boxProblems) as BoxKey[])[0];
        if (first && first !== serverProblem?.field) {
          setMessage({ error: boxProblems[first] });
          focusBox(first);
          return;
        }
        // A trade-in still to fill in: its model, its value.
        if ("error" in tradeCheck) {
          setMessage({ error: tradeCheck.error });
          setServerProblem({ field: tradeCheck.field, error: tradeCheck.error });
          focusBox(tradeCheck.field);
          return;
        }
        // A plate still to pick the class of, or a sticker or plate with
        // nobody on file to log it for (the box says so as it's typed).
        if ("error" in stickerCheck) {
          setMessage({ error: stickerCheck.error });
          setServerProblem({ field: stickerCheck.field, error: stickerCheck.error });
          focusBox(stickerCheck.field);
          return;
        }
        if (stickerCheck.stickers.length > 0 && !onFileOrNew) {
          setMessage({ error: STICKER_NEEDS_CUSTOMER });
          focusBox(saleStickerBox(stickerCheck.stickers[0]));
          return;
        }
        sending.current = true;
        formProps.onSubmit(event);
      }}
      onKeyDown={enterGoesOn}
      className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_19rem]"
      data-nusr-sale-form
    >
      {sale && <input type="hidden" name="id" value={sale.id} />}
      {back && <input type="hidden" name="back" value={back} />}
      <input type="hidden" name="customerId" value={customer?.id ?? ""} />
      <input ref={nextInput} type="hidden" name="next" defaultValue="done" />
      <datalist id="nusr-salespeople">
        {suggestions.salespeople.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      <datalist id="nusr-finance">
        {suggestions.financeCompanies.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      <datalist id="nusr-categories">
        {[...new Set([...CATEGORIES, ...suggestions.categories])].map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      <datalist id="nusr-models">
        {suggestions.models.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      <datalist id="nusr-coms">
        {suggestions.comsNumbers.map((number) => (
          <option key={number} value={number} />
        ))}
      </datalist>

      <div className="min-w-0 space-y-5">
        <Section title="The sale">
          <Field name="soldOn" values={values} set={set} type="date" required />
          <Field name="salesperson" values={values} set={set} list="nusr-salespeople" maxLength={SALE_LIMITS.salesperson} />
          <fieldset>
            <legend className={labelClass}>{SALE_LABELS.condition}</legend>
            <div className="mt-1.5 grid h-12 grid-cols-2 gap-1 rounded-lg border border-white/10 bg-forest-950/70 p-1">
              {(["new", "used"] as const).map((option) => (
                <label
                  key={option}
                  className={`flex cursor-pointer items-center justify-center rounded-md text-sm font-medium transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-glow/40 ${
                    condition === option ? "bg-glow/15 text-glow" : "text-ink-muted hover:text-ink"
                  }`}
                >
                  <input
                    type="radio"
                    name="condition"
                    value={option}
                    checked={condition === option}
                    onChange={() => set("condition", option)}
                    className="sr-only"
                  />
                  {option === "new" ? "New" : "Used"}
                </label>
              ))}
            </div>
          </fieldset>
          <div>
            <label htmlFor="sale-unitType" className={labelClass}>
              {SALE_LABELS.unitType}
            </label>
            <select
              id="sale-unitType"
              name="unitType"
              value={unitType}
              onChange={(event) => set("unitType", event.target.value)}
              className={`${inputClass} appearance-none`}
            >
              {UNIT_TYPES.map((type) => (
                <option key={type} value={type}>
                  {UNIT_TYPE_LABELS[type]}
                </option>
              ))}
            </select>
          </div>
          <Field
            name="category"
            values={shown}
            set={set}
            list="nusr-categories"
            maxLength={SALE_LIMITS.category}
            hint={!touched.has("category") && !values.category && category ? "From the model." : undefined}
          />
        </Section>

        <Section title="Customer" columns="sm:grid-cols-2">
          <div className="sm:col-span-2">
            {customer ? (
              <div className="flex min-h-12 flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg border border-glow/40 bg-glow/5 px-3.5 py-2" data-nusr-customer>
                <span className="min-w-0 text-sm break-words">
                  <span className="font-medium text-ink">{customer.name}</span>
                  <span className="text-ink-muted"> · on file{customer.detail ? ` · ${customer.detail}` : ""}</span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    // Their details go with them: the next customer is picked or typed afresh.
                    picked.current = null;
                    setCustomer(null);
                    setTheirVehicles([]);
                    setValues((old) => ({ ...old, customerName: "", customerPhone: "", customerAddress: "" }));
                    requestAnimationFrame(() => customerInput.current?.focus());
                  }}
                  className="min-h-11 rounded-lg px-2 text-sm font-medium text-glow/90 hover:text-glow hover:underline focus-visible:ring-2 focus-visible:ring-glow/40 focus-visible:outline-none"
                >
                  Change
                </button>
              </div>
            ) : (
              <CustomerSearch onPick={(choice) => void pickCustomer(choice)} inputRef={customerInput} />
            )}
          </div>
          <Field name="customerName" values={values} set={set} required maxLength={SALE_LIMITS.customerName} wide />
          <Field name="customerPhone" values={values} set={set} type="tel" maxLength={SALE_LIMITS.customerPhone} />
          <Field name="customerAddress" values={values} set={set} maxLength={SALE_LIMITS.customerAddress} hint="Street, town, state ZIP" />
          {!customer && (
            <label className="flex min-h-11 items-center gap-3 text-sm text-ink sm:col-span-2">
              <input
                type="checkbox"
                name="addCustomer"
                value="on"
                checked={addCustomer}
                onChange={(event) => setAddCustomer(event.target.checked)}
                className="size-5 accent-glow"
              />
              Add them to Customers, so the next sale finds them
            </label>
          )}
          {onFileOrNew && (wholeVin || tradeWholeVin) && (
            <label className="flex min-h-11 items-center gap-3 text-sm text-ink sm:col-span-2">
              <input
                type="checkbox"
                name="addVehicle"
                value="on"
                checked={addVehicle}
                onChange={(event) => setAddVehicle(event.target.checked)}
                className="size-5 accent-glow"
              />
              {wholeVin && tradeWholeVin
                ? "Add the unit to their vehicles as bought from us, and the trade-in as sold to us"
                : tradeWholeVin
                  ? "Add the trade-in to their vehicles as sold to us"
                  : "Add the unit to their vehicles as bought from us (unless it's there already)"}
            </label>
          )}
        </Section>

        <Section title="Unit">
          <Field
            name="vin"
            values={values}
            set={set}
            maxLength={SALE_LIMITS.vin + 6}
            spellCheck={false}
            autoCapitalize="characters"
            className={`${inputClass} font-mono tracking-wide uppercase`}
            wide
            hint={
              shownDecode ? (
                <>
                  {soldBefore ? (
                    earlier === "again" ? (
                      <span data-nusr-vin-sold>
                        Sold again {soldBefore.condition === "new" ? "new" : "used"} {formatDay(soldBefore.soldOn)} to {soldBefore.customerName}.{" "}
                      </span>
                    ) : (
                      <span className="text-trail" data-nusr-vin-sold>
                        In the NUSR already: sold {soldBefore.condition === "new" ? "new" : "used"} {formatDay(soldBefore.soldOn)} to {soldBefore.customerName}.{" "}
                        {earlier === "trade" ? "A trade coming back, so it's Used unless you say otherwise." : "Check it isn't logged twice."}{" "}
                      </span>
                    )
                  ) : null}
                  {shownDecode.model
                    ? `Model list: ${[shownDecode.year, shownDecode.model].filter(Boolean).join(" ")}${shownDecode.modelNumber ? ` (${shownDecode.modelNumber})` : ""}.`
                    : lastModel?.model
                      ? `A ${[shownDecode.year, lastModel.model].filter(Boolean).join(" ")}, as sold ${formatDay(lastModel.soldOn)}.`
                      : shownDecode.year
                        ? `A ${shownDecode.year}; not in the model list.`
                        : ""}
                  {shownDecode.onFile ? ` On file: ${shownDecode.onFile.label}, ${shownDecode.onFile.relation === "sold" ? "sold to us by" : "of"} ${shownDecode.onFile.customerName}.` : ""}
                  {shownDecode.onLoc ? (
                    <span data-nusr-vin-on-loc>
                      {` On the LOC${shownDecode.onLoc.stockNumber ? ` as stock # ${shownDecode.onLoc.stockNumber}` : ""}: `}
                      {shownDecode.onLoc.onLoc ? `${formatMoney(shownDecode.onLoc.cost)} owed on the line, to pay off once it's sold.` : "a unit we own."}
                    </span>
                  ) : null}
                  {!shownDecode.checkDigitOk ? " Its check digit doesn't match: a character may be off." : ""}
                </>
              ) : (
                "A whole VIN fills in the year and model from the shop's earlier sales and its model list."
              )
            }
          />
          <Field name="unitYear" values={values} set={set} inputMode="numeric" maxLength={4} />
          <Field name="unitModel" values={values} set={set} list="nusr-models" maxLength={SALE_LIMITS.unitModel} />
          {(["sticker", "plate"] as const).map((box) => (
            <StickerField
              key={box}
              box={box}
              values={sticker}
              set={setStickerBox}
              nextOnHand={nextOnHand}
              logged={stickers}
              customerName={values.customerName}
              onFile={onFileOrNew}
            />
          ))}
        </Section>

        <Section title="Unit price">
          {lastModel && pricesToUse.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border border-glow/30 bg-glow/5 px-3.5 py-2 text-sm sm:col-span-2 xl:col-span-3" data-nusr-last-prices>
              <p className="min-w-0 text-ink">
                The last {lastModel.model ?? "of this model"} sold, {formatDay(lastModel.soldOn)}:{" "}
                {lastPrices.map(([name, cents]) => `${SALE_LABELS[name]} ${formatMoney(cents)}`).join(" · ")}
              </p>
              <button
                type="button"
                onClick={() => {
                  for (const [name, cents] of pricesToUse) set(name, moneyInput(cents));
                }}
                className="min-h-11 rounded-lg px-3 text-sm font-medium text-glow hover:bg-glow/10 focus-visible:ring-2 focus-visible:ring-glow/40 focus-visible:outline-none"
              >
                Use {pricesToUse.length === lastPrices.length ? "these" : "the rest"}
              </button>
            </div>
          )}
          {(["msrp", "salesPrice", "dealerCost", "unitLabor", "rebate"] as const).map((name) => (
            <MoneyField key={name} name={name} values={values} set={set} />
          ))}
        </Section>

        <TradeInSection
          existing={tradeIns}
          trading={trading}
          onStart={() => {
            setTrading(true);
            requestAnimationFrame(() => document.getElementById("sale-tradeVin")?.focus());
          }}
          onStop={clearTrade}
          values={tradeShown}
          set={setTradeBox}
          decode={shownTradeDecode}
          stockFromVin={tradeStockFromVin !== null}
          theirVehicles={theirVehicles.filter((vehicle) => vehicle.relation !== "sold")}
          onPickVehicle={(vehicle) => {
            setTrade((old) => ({ ...old, tradeVin: vehicle.vin ?? "", tradeYear: vehicle.year === null ? "" : String(vehicle.year), tradeModel: vehicle.model ?? "" }));
            setTradeTouched((old) => new Set([...old, "tradeVin", "tradeYear", "tradeModel"]));
            requestAnimationFrame(() => document.getElementById(vehicle.vin ? "sale-tradeValue" : "sale-tradeVin")?.focus());
          }}
        />

        <Section title="Accessories">
          {(["accPrice", "accCost", "accLabor"] as const).map((name) => (
            <MoneyField key={name} name={name} values={values} set={set} />
          ))}
        </Section>

        <Section title="Service contract and rewards">
          {(["escPrice", "escCost", "rewards"] as const).map((name) => (
            <MoneyField key={name} name={name} values={values} set={set} />
          ))}
        </Section>

        <Section title="Financing and payoff">
          <Field name="financeCompany" values={values} set={set} list="nusr-finance" maxLength={SALE_LIMITS.financeCompany} hint="Blank for cash." />
          <MoneyField name="amountFinanced" values={values} set={set} />
          <MoneyField name="downPayment" values={values} set={set} />
          <Field
            name="fundingReceivedOn"
            values={values}
            set={set}
            type="date"
            hint={
              !values.fundingReceivedOn && values.soldOn && !values.amountFinanced.trim() ? (
                <button
                  type="button"
                  onClick={() => set("fundingReceivedOn", values.soldOn)}
                  className="-mx-1 inline-flex min-h-11 items-center px-1 font-medium text-glow/90 hover:text-glow hover:underline focus-visible:ring-2 focus-visible:ring-glow/40 focus-visible:outline-none"
                  data-nusr-same-day
                >
                  Same day as the sale (cash)
                </button>
              ) : undefined
            }
          />
          <Field name="paidOn" values={values} set={set} type="date" hint="When the unit was paid off." />
          <Field name="comsNumber" values={values} set={set} list="nusr-coms" maxLength={SALE_LIMITS.comsNumber} spellCheck={false} />
        </Section>

        <Section title="Holdback and bonus">
          <Field
            name="holdbackRateBp"
            values={shown}
            set={set}
            inputMode="decimal"
            hint={unitType === "whole_good" ? "% of MSRP." : "No holdback on this kind of deal."}
          />
          <Field name="bonusRateBp" values={values} set={set} inputMode="decimal" hint="% of the total profit." />
          <MoneyField name="bonusAdjustment" values={values} set={set} />
        </Section>

        <div className={sectionClass}>
          <label htmlFor="sale-notes" className={labelClass}>
            {SALE_LABELS.notes}
          </label>
          <textarea
            id="sale-notes"
            name="notes"
            value={values.notes}
            onChange={(event) => set("notes", event.target.value)}
            rows={3}
            maxLength={SALE_LIMITS.notes}
            className={`${inputBaseClass} mt-1.5 h-auto py-3`}
          />
        </div>
      </div>

      <aside className="space-y-4 lg:sticky lg:top-4" aria-label="What it comes to">
        <div className={sectionClass} data-nusr-figures>
          <h2 className="text-base font-semibold text-ink">What it comes to</h2>
          <dl className="mt-3 divide-y divide-white/10 text-sm">
            <Figure label="Unit profit" value={formatMoney(figures.unitProfit)} sub={formatPct(figures.unitProfitPct)} />
            <Figure label="Acc. profit" value={formatMoney(figures.accProfit)} sub={formatPct(figures.accProfitPct)} />
            <Figure label="ESC profit" value={formatMoney(figures.escProfit)} />
            <Figure label="Holdback" value={formatMoney(figures.holdback)} />
            <Figure label="Total profit" value={formatMoney(figures.totalProfit)} sub={formatPct(figures.profitPct)} strong />
            <Figure label="Total bonus" value={formatMoney(figures.totalBonus)} />
            <Figure label="Holdback bonus" value={formatMoney(figures.holdbackBonus)} />
            <Figure label="Sales bonus" value={formatMoney(figures.salesBonus)} strong />
            {figures.discount !== null && <Figure label="Off MSRP" value={formatMoney(figures.discount)} />}
          </dl>
          {(flags.awaitingFunding || flags.notPaidOff) && (
            <p className="mt-3 text-xs leading-5 text-trail">
              {[flags.awaitingFunding && "Awaiting funding", flags.notPaidOff && "Not paid off yet"].filter(Boolean).join(" · ")}
            </p>
          )}
        </div>
        <Feedback state={message} />
        <div className="space-y-3">
          <button
            type="submit"
            aria-disabled={pending}
            onClick={() => {
              if (nextInput.current && !sending.current) nextInput.current.value = "done";
            }}
            className={`${primaryButtonClass} aria-disabled:cursor-wait aria-disabled:opacity-70`}
          >
            {sale ? (pending ? "Saving…" : "Save changes") : pending ? "Logging…" : "Log sale"}
          </button>
          {!sale && (
            <button
              type="submit"
              aria-disabled={pending}
              onClick={() => {
                if (nextInput.current && !sending.current) nextInput.current.value = "another";
              }}
              className={`${secondaryButtonClass} aria-disabled:cursor-wait aria-disabled:opacity-70`}
              data-nusr-another
            >
              Log and start another
            </button>
          )}
        </div>
      </aside>
    </form>
    </ProblemsContext.Provider>
  );
}

// A box by its field, to put the focus in it (New or Used by its choice).
function focusBox(field: string) {
  const box = field === "condition" ? document.querySelector<HTMLInputElement>('input[name="condition"]:checked') : document.getElementById(`sale-${field}`);
  box?.focus();
}

// Enter in a box goes on to the next one, as in a spreadsheet: only the
// buttons log or save the sale, so an Enter never sends half a sale.
function enterGoesOn(event: KeyboardEvent<HTMLFormElement>) {
  const target = event.target;
  if (event.key !== "Enter" || event.defaultPrevented || event.nativeEvent.isComposing) return;
  if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement) || ["submit", "button", "file"].includes(target.type)) return;
  event.preventDefault();
  const boxes = [...event.currentTarget.querySelectorAll<HTMLElement>("input:not([type=hidden]):not([disabled]), select:not([disabled]), textarea:not([disabled]), button[type=submit]")].filter(
    (box) => !(box instanceof HTMLInputElement && box.type === "radio" && !box.checked),
  );
  boxes[boxes.indexOf(target) + 1]?.focus();
}

const removeButtonClass =
  "h-12 rounded-lg border border-trail/50 text-base font-medium text-trail transition hover:bg-trail/10 focus-visible:ring-2 focus-visible:ring-trail/40 focus-visible:outline-none disabled:opacity-60";

// Remove, asking first; the Activity log keeps what the sale was.
export function RemoveSaleForm({ sale, back = "" }: { sale: { id: string; label: string }; back?: string }) {
  const { state, pending, formProps } = useFormAction<SaleFormState>(removeSaleAction, {});
  const [confirming, setConfirming] = useState(false);
  const removeButton = useRef<HTMLButtonElement>(null);
  return (
    <form {...formProps} className="space-y-4">
      <input type="hidden" name="id" value={sale.id} />
      {back && <input type="hidden" name="back" value={back} />}
      <Feedback state={state} />
      {confirming ? (
        <div className="space-y-3">
          <p id="remove-question" className="text-sm text-ink">
            Remove the sale of {sale.label} from the NUSR? The Activity log keeps a record of what it was.
          </p>
          <div className="flex gap-3">
            <button type="submit" disabled={pending} autoFocus aria-describedby="remove-question" className={`${removeButtonClass} flex-1`}>
              {pending ? "Removing…" : "Yes, remove"}
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                setConfirming(false);
                requestAnimationFrame(() => removeButton.current?.focus());
              }}
              className="h-12 rounded-lg px-4 text-sm text-ink-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-glow/40 focus-visible:outline-none"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button ref={removeButton} type="button" onClick={() => setConfirming(true)} className={`${removeButtonClass} w-full`}>
          Remove from the NUSR
        </button>
      )}
    </form>
  );
}
