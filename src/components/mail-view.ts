// Shared by server pages and the client popup (mail-dialog.tsx).

export type MailView = {
  fromName: string;
  from: string;
  receivedAt: string;
  subject: string;
  body: string;
  attachments?: { filename: string; size: number; text?: string | null }[];
};

/** Pick the fields the popup needs (keeps the data sent to the browser small). */
export function mailView(m: MailView): MailView {
  return {
    fromName: m.fromName,
    from: m.from,
    receivedAt: m.receivedAt,
    subject: m.subject,
    body: m.body,
    attachments: m.attachments?.map((a) => ({ filename: a.filename, size: a.size, text: a.text ?? null })),
  };
}
