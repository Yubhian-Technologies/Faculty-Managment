import type { TermsBlock } from "@/lib/payments/terms";
import { VWU_PAYMENT_TERMS } from "@/lib/payments/termsText.vwu";

// The wording of a college's payment terms, shared by the public page and the popup before payment.
const TEXT: Record<string, TermsBlock[]> = { vwu: VWU_PAYMENT_TERMS };

export function PaymentTermsText({ slug }: { slug: string }) {
  return (
    <div className="space-y-4">
      {TEXT[slug]?.map((block, i) =>
        block.kind === "heading" ? <h2 key={i} className="pt-4 text-base font-semibold">{block.text}</h2>
          : block.kind === "item" ? (
            <p key={i} className="flex gap-3 pl-2 text-sm leading-relaxed"><span className="w-5 shrink-0 tabular-nums">{block.marker}</span><span>{block.text}</span></p>
          ) : <p key={i} className="text-sm leading-relaxed">{block.text}</p>,
      )}
    </div>
  );
}
