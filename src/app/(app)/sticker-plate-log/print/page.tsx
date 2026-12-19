import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { PrintButton } from "@/components/app/print-button";
import { LoadingLine } from "@/components/app/ui";
import { cleanListQuery, listHref } from "@/lib/diagnose-list-rules";
import { requireCapability } from "@/lib/session";
import { exportStickerLog } from "@/lib/sticker-log";
import { loggedDay, parseKindFilter, parseOnHandFilter, stickerLogPrintout } from "@/lib/sticker-log-rules";

export const metadata: Metadata = { title: "Sticker & Plate log printout" };

export default function StickerLogPrintPage(props: PageProps<"/sticker-plate-log/print">) {
  return (
    <Suspense fallback={<LoadingLine />}>
      <Printout searchParams={props.searchParams} />
    </Suspense>
  );
}

// The Sticker & Plate log on paper, or as a PDF from the print dialog:
// every entry its search and filters find (handed out or on hand, one
// kind or all), not just a page of them, the oldest first, with each
// sticker or plate number first, black on white (stickerLogPrintout in
// src/lib/sticker-log-rules.ts). On screen it shows as the page will
// print; back is the log as it was.
async function Printout({ searchParams }: { searchParams: PageProps<"/sticker-plate-log/print">["searchParams"] }) {
  const user = await requireCapability("repair_orders.intake");
  const params = await searchParams;
  const query = cleanListQuery(typeof params.q === "string" ? params.q : "");
  const kind = parseKindFilter(params.type);
  const onHand = parseOnHandFilter(params.status);
  const rows = await exportStickerLog(user.shop.id, { query, kind, onHand });
  const printout = stickerLogPrintout(rows, { query, kind, onHand });
  // The log as it was: its filters, then its search.
  const filters = new URLSearchParams();
  if (onHand) filters.set("status", "on-hand");
  if (kind) filters.set("type", kind);
  const back = listHref(query, 1, `/sticker-plate-log${filters.toString() ? `?${filters}` : ""}`);
  return (
    <div className="mx-auto max-w-[8.5in] space-y-4">
      {/* The page's size and margins, for this printout only. */}
      <style>{"@page { size: letter portrait; margin: 0.5in; }"}</style>
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link href={back} className="text-sm text-glow/90 hover:text-glow hover:underline" data-sticker-printout-back>
          ‹ Sticker & Plate log
        </Link>
        <div className="flex flex-wrap items-center gap-3 text-sm text-ink-muted">
          <span>Pick “Save as PDF” as the printer for a PDF.</span>
          <PrintButton />
        </div>
      </div>
      <article className="rounded-lg bg-white p-8 text-black shadow-xl print:rounded-none print:p-0 print:shadow-none" data-sticker-printout>
        <header className="mb-3 border-b border-neutral-400 pb-2">
          <div className="flex flex-wrap items-baseline justify-between gap-x-6">
            <h1 className="text-[14pt] font-bold">{printout.title}</h1>
            <p className="text-[9pt] text-neutral-700">
              {user.shop.name} · printed {loggedDay()(new Date())}
            </p>
          </div>
          <p className="mt-0.5 text-[10pt]" data-sticker-printout-counts>
            {printout.counts}
          </p>
        </header>
        {printout.rows.length === 0 ? (
          <p className="text-[10pt]">Nothing to print: no sticker or plate matches.</p>
        ) : (
          <table className="w-full border-collapse text-[9.5pt] leading-tight">
            {/* Printed, the headings repeat at the top of every page. */}
            <thead>
              <tr>
                {printout.headings.map((heading) => (
                  <th key={heading} scope="col" className="border border-neutral-400 bg-neutral-100 px-2 py-1 text-left font-semibold whitespace-nowrap">
                    {heading}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {printout.rows.map(([number, ...rest], index) => (
                <tr key={index} className="break-inside-avoid" data-sticker-printout-row>
                  <th scope="row" className="border border-neutral-300 px-2 py-1 text-left font-mono font-semibold tracking-wide whitespace-nowrap">
                    {number}
                  </th>
                  {rest.map((cell, column) => (
                    <td key={column} className="border border-neutral-300 px-2 py-1 align-top">
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </article>
    </div>
  );
}
