import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Download } from "lucide-react";
import { PaymentTermsText } from "@/components/payments/PaymentTermsText";
import { paymentTermsBySlug } from "@/lib/payments/terms";

// Public: a college's online payment terms; the popup before payment (components/payments/usePaymentTerms.tsx) links here.

export const metadata: Metadata = { title: "Payment Terms and Conditions" };

export default async function PaymentTermsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const terms = paymentTermsBySlug(slug);
  if (!terms) notFound();

  return (
    <main className="min-h-screen bg-muted/30 px-4 py-8 text-foreground">
      <article className="mx-auto max-w-3xl space-y-4 rounded-xl border bg-background p-6 sm:p-8">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b pb-4">
          <div>
            <h1 className="text-xl font-semibold">Terms and Conditions for Online Payments</h1>
            <p className="text-sm text-muted-foreground">{terms.collegeName}</p>
          </div>
          <a href={terms.pdf} download={terms.downloadName} className="inline-flex h-10 items-center gap-2 rounded-md border px-4 text-sm font-medium hover:bg-muted">
            <Download className="h-4 w-4" aria-hidden="true" />Download PDF
          </a>
        </header>
        <PaymentTermsText slug={terms.slug} />
      </article>
    </main>
  );
}
