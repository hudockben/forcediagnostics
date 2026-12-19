"use client";

// Opens the browser's print dialog, where Save as PDF is one of the
// printers: on a printout's page (NUSR's, a sale's, the Sticker & Plate
// log's), and not on the paper itself.
export function PrintButton() {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className="inline-flex min-h-11 items-center rounded-lg bg-trail px-5 text-sm font-semibold text-charcoal-900 transition hover:bg-trail-bright focus-visible:ring-2 focus-visible:ring-trail/60 focus-visible:outline-none print:hidden"
      data-print-button
    >
      Print or save as PDF
    </button>
  );
}
