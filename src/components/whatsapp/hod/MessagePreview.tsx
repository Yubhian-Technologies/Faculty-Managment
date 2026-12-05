"use client";

import { renderMidReportBody } from "@/lib/whatsapp/midReportConfig";

export interface MidReportMessage { header: string; body: string; footer: string }

/** The WhatsApp message as the parent will read it: the college's approved header, body (with the 8 values), footer. */
export function MessagePreview({ variables, message }: { variables: string[]; message: MidReportMessage }) {
  return (
    <div className="rounded-xl bg-[#e5ddd5] p-3 dark:bg-zinc-800">
      <div className="max-w-md rounded-lg bg-white p-3 text-[13px] leading-relaxed text-zinc-900 shadow-sm dark:bg-zinc-900 dark:text-zinc-100">
        {message.header && <p className="mb-2 font-semibold">{message.header}</p>}
        <p className="whitespace-pre-wrap">{renderMidReportBody(message.body, variables)}</p>
        {message.footer && <p className="mt-2 text-xs text-zinc-500">{message.footer}</p>}
      </div>
      <ol className="mt-3 grid gap-x-4 gap-y-0.5 text-[11px] text-zinc-600 dark:text-zinc-400 sm:grid-cols-2">
        {variables.map((v, i) => <li key={i} className="truncate" title={v}><span className="font-mono">{`{{${i + 1}}}`}</span> {v}</li>)}
      </ol>
    </div>
  );
}
