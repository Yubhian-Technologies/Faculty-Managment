// Online payment terms shown beside every Pay button. They are each college's own legal document, so a college with no
// terms here shows no link.

export interface TermsBlock { kind: "heading" | "para" | "item"; marker?: string; text: string }

export interface PaymentTerms { slug: string; collegeName: string; pdf: string; downloadName: string }

const VWU: PaymentTerms = {
  slug: "vwu",
  collegeName: "Vishnu Women's University",
  pdf: "/terms/vwu-payment-terms.pdf",
  downloadName: "VWU Payment Terms and Conditions.pdf",
};

const BY_COLLEGE: Record<string, PaymentTerms> = { c3a1195c049c44ca9945: VWU };

export const paymentTermsFor = (collegeId: string | null | undefined): PaymentTerms | null =>
  (collegeId && BY_COLLEGE[collegeId]) || null;

export const paymentTermsBySlug = (slug: string): PaymentTerms | null =>
  Object.values(BY_COLLEGE).find((t) => t.slug === slug) ?? null;

export const paymentTermsPath = (terms: PaymentTerms) => `/terms/payments/${terms.slug}`;
