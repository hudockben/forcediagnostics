import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { LocalTime } from "@/components/app/local-time";
import { PrintButton } from "@/components/app/print-button";
import { LoadingLine } from "@/components/app/ui";
import { tradeInsForSale } from "@/lib/loc";
import { locUnitLabel } from "@/lib/loc-rules";
import { getSale } from "@/lib/nusr";
import { formatDay, logSearch, shopToday, shopYear } from "@/lib/nusr-rules";
import { saleSheet } from "@/lib/nusr-sale-sheet";
import { requireCapability } from "@/lib/session";
import { stickersForSale } from "@/lib/sticker-log";

export const metadata: Metadata = { title: "Sale printout" };

export default function SalePrintPage(props: PageProps<"/nusr/[id]/print">) {
  return (
    <Suspense fallback={<LoadingLine />}>
      <SalePrintout params={props.params} searchParams={props.searchParams} />
    </Suspense>
  );
}

// One sale on paper, or as a PDF from the print dialog: a letter page,
// black on white, with the sale's sections down the left and what it
// comes to on the right (saleSheet in src/lib/nusr-sale-sheet.ts). On
// screen it shows as the page will print. Back is where it was opened
// from: the sale (Print or PDF on its page), or the log (a row's Print,
// ?from=log), as it was (its search, "?year=2025…").
async function SalePrintout({
  params,
  searchParams,
}: {
  params: PageProps<"/nusr/[id]/print">["params"];
  searchParams: PageProps<"/nusr/[id]/print">["searchParams"];
}) {
  const user = await requireCapability("sales.log");
  const { id } = await params;
  const query = await searchParams;
  const back = logSearch(query.back, shopYear());
  const fromLog = query.from === "log";
  const sale = await getSale(user.shop.id, id);
  if (!sale) notFound();
  const [stickers, tradeIns] = await Promise.all([stickersForSale(user.shop.id, sale.id), tradeInsForSale(user.shop.id, sale.id)]);
  const sheet = saleSheet(sale, {
    stickers,
    tradeIns: tradeIns.map((unit) => ({ label: locUnitLabel(unit), vin: unit.vin, stockNumber: unit.stockNumber, cost: unit.cost })),
  });
  return (
    <div className="mx-auto max-w-[8.5in] space-y-4">
      {/* The page's size and margins, for this printout only. */}
      <style>{"@page { size: letter portrait; margin: 0.5in; }"}</style>
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link
          href={fromLog ? `/nusr${back}` : `/nusr/${sale.id}${back ? `?back=${encodeURIComponent(back)}` : ""}`}
          className="text-sm text-glow/90 hover:text-glow hover:underline"
          data-nusr-printout-back
        >
          {fromLog ? "‹ NUSR" : "‹ The sale"}
        </Link>
        <div className="flex flex-wrap items-center gap-3 text-sm text-ink-muted">
          <span>Pick “Save as PDF” as the printer for a PDF.</span>
          <PrintButton />
        </div>
      </div>
      <article className="rounded-lg bg-white p-8 text-black shadow-xl print:rounded-none print:p-0 print:shadow-none" data-nusr-sale-printout>
        <header className="mb-4 border-b border-neutral-400 pb-2">
          <div className="flex flex-wrap items-baseline justify-between gap-x-6">
            <h1 className="text-[15pt] font-bold">{sheet.title}</h1>
            <p className="text-[9pt] text-neutral-700">
              {user.shop.name} · printed {formatDay(shopToday())}
            </p>
          </div>
          <p className="mt-0.5 text-[10pt]">
            {sheet.sold}
            {sheet.toDo.length > 0 && <span className="font-semibold"> · {sheet.toDo.join(" · ")}</span>}
          </p>
        </header>
        <div className="grid gap-6 sm:grid-cols-[minmax(0,1fr)_15rem] print:grid-cols-[minmax(0,1fr)_2.2in]">
          <div className="grid content-start gap-x-6 gap-y-4 sm:grid-cols-2 print:grid-cols-2">
            {sheet.sections.map((section) => (
              <section key={section.title} className={`break-inside-avoid ${section.wide ? "sm:col-span-2 print:col-span-2" : ""}`} data-nusr-sheet-section={section.title}>
                <h2 className="mb-1 border-b border-neutral-300 pb-0.5 text-[9pt] font-semibold tracking-wide text-neutral-700 uppercase">{section.title}</h2>
                {section.text !== undefined ? (
                  <p className="min-h-[0.6in] text-[10pt] whitespace-pre-line">{section.text}</p>
                ) : (
                  <dl className="text-[10pt]">
                    {section.lines.map((line, index) => (
                      <div key={index} className="flex items-baseline justify-between gap-3 py-0.5" data-nusr-sheet-line={line.label}>
                        <dt className="shrink-0 text-neutral-600">{line.label}</dt>
                        <dd className="min-w-0 text-right">
                          <span className={line.mono ? "font-mono tracking-wide" : undefined}>{line.value || "—"}</span>
                          {line.note && <span className="block text-[8.5pt] text-neutral-600">{line.note}</span>}
                        </dd>
                      </div>
                    ))}
                  </dl>
                )}
              </section>
            ))}
          </div>
          <aside className="break-inside-avoid self-start rounded border border-neutral-400 p-3" data-nusr-sheet-figures>
            <h2 className="mb-1 text-[9pt] font-semibold tracking-wide text-neutral-700 uppercase">What it comes to</h2>
            <dl className="divide-y divide-neutral-200 text-[10pt]">
              {sheet.figures.map((figure) => (
                <div key={figure.label} className="flex items-baseline justify-between gap-3 py-1">
                  <dt className={figure.strong ? "font-semibold" : "text-neutral-600"}>{figure.label}</dt>
                  <dd className={`text-right tabular-nums ${figure.strong ? "font-bold" : ""}`}>
                    {figure.value}
                    {figure.sub && <span className="block text-[8.5pt] font-normal text-neutral-600">{figure.sub}</span>}
                  </dd>
                </div>
              ))}
            </dl>
          </aside>
        </div>
        <footer className="mt-5 border-t border-neutral-300 pt-1.5 text-[8.5pt] text-neutral-600">
          Logged{sale.createdBy ? ` by ${sale.createdBy}` : ""} <LocalTime value={sale.createdAt.toISOString()} year />
          {sale.updatedAt.getTime() !== sale.createdAt.getTime() && (
            <>
              {" · last changed "}
              <LocalTime value={sale.updatedAt.toISOString()} year />
            </>
          )}
        </footer>
      </article>
    </div>
  );
}
