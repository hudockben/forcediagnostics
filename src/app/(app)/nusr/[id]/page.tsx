import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { Card, LoadingLine, PageHeading } from "@/components/app/ui";
import { LocalTime } from "@/components/app/local-time";
import { tradeInsForSale } from "@/lib/loc";
import { locUnitLabel } from "@/lib/loc-rules";
import { getSale, saleSuggestions } from "@/lib/nusr";
import { DEFAULT_BONUS_RATE_BP, DEFAULT_HOLDBACK_RATE_BP, formatDay, logSearch, saleValues, shopToday, shopYear, unitLabel } from "@/lib/nusr-rules";
import { requireCapability } from "@/lib/session";
import { getCustomerChoice, getStickerStock, stickersForSale } from "@/lib/sticker-log";
import { entryLabel, nextOfEachKind } from "@/lib/sticker-log-rules";

import { RemoveSaleForm, SaleForm, SavedNotice, WidePage } from "../forms";

export const metadata: Metadata = { title: "Sale" };

const printLink =
  "inline-flex min-h-11 items-center rounded-lg border border-glow/30 px-4 text-sm font-medium text-glow transition hover:border-glow/50 hover:bg-glow/10 focus-visible:ring-2 focus-visible:ring-glow/40 focus-visible:outline-none";

export default function SalePage(props: PageProps<"/nusr/[id]">) {
  return (
    <Suspense fallback={<LoadingLine />}>
      <SaleScreen params={props.params} searchParams={props.searchParams} />
    </Suspense>
  );
}

// One sale, to correct, print or remove; back is the log it was opened
// from.
async function SaleScreen({ params, searchParams }: { params: PageProps<"/nusr/[id]">["params"]; searchParams: PageProps<"/nusr/[id]">["searchParams"] }) {
  const user = await requireCapability("sales.log");
  const { id } = await params;
  const query = await searchParams;
  const back = logSearch(query.back, shopYear());
  const sale = await getSale(user.shop.id, id);
  if (!sale) notFound();
  const [suggestions, customer, tradeIns, stickers, stock] = await Promise.all([
    saleSuggestions(user.shop.id),
    sale.customerId ? getCustomerChoice(user.shop.id, sale.customerId) : Promise.resolve(null),
    tradeInsForSale(user.shop.id, sale.id),
    stickersForSale(user.shop.id, sale.id),
    getStickerStock(user.shop.id),
  ]);
  // A trade-in or a sticker saved with a correction changes the page
  // without changing the sale: it's shown fresh all the same.
  const version = [sale.updatedAt.toISOString(), tradeIns.length, stickers.length].join("|");
  const label = `${unitLabel(sale)} to ${sale.customerName}`;
  return (
    <WidePage className="space-y-6">
      <div>
        <Link href={`/nusr${back}`} className="text-sm text-glow/90 hover:text-glow hover:underline">
          ‹ NUSR
        </Link>
        <PageHeading
          title={label}
          action={
            <Link href={`/nusr/${sale.id}/print${back ? `?back=${encodeURIComponent(back)}` : ""}`} className={printLink} data-nusr-sale-print>
              Print or PDF
            </Link>
          }
          description={
            <>
              Sold {formatDay(sale.soldOn)}
              {sale.salesperson ? ` by ${sale.salesperson}` : ""}. Logged
              {sale.createdBy ? ` by ${sale.createdBy}` : ""} <LocalTime value={sale.createdAt.toISOString()} year />
              {sale.customerId && (
                <>
                  {" · "}
                  <Link href={`/customers/${sale.customerId}`} className="text-glow/90 hover:text-glow hover:underline">
                    Their customer record
                  </Link>
                </>
              )}
            </>
          }
        />
      </div>
      {/* A new one for each save, so a save after a problem says so again. */}
      {query.saved === "1" && <SavedNotice key={`saved-${version}`} />}
      <SaleForm
        // Next keeps a visited page alive: a sale saved since is shown fresh.
        key={version}
        sale={{ id: sale.id, values: saleValues(sale), customer }}
        back={back}
        tradeIns={tradeIns.map((unit) => ({ id: unit.id, label: locUnitLabel(unit), stockNumber: unit.stockNumber, cost: unit.cost }))}
        stickers={stickers.map((entry) => ({ id: entry.id, label: entryLabel(entry.plateClass), stickerNumber: entry.stickerNumber }))}
        nextOnHand={nextOfEachKind(stock)}
        defaults={{ soldOn: shopToday(), holdbackRateBp: DEFAULT_HOLDBACK_RATE_BP, bonusRateBp: DEFAULT_BONUS_RATE_BP }}
        suggestions={{
          salespeople: suggestions.salespeople,
          financeCompanies: suggestions.financeCompanies,
          categories: suggestions.categories,
          models: suggestions.models,
          comsNumbers: suggestions.comsNumbers,
        }}
      />
      <div className="max-w-md">
        <Card title="Remove">
          <RemoveSaleForm sale={{ id: sale.id, label }} back={back} />
        </Card>
      </div>
    </WidePage>
  );
}
