import type { DocumentReference, DocumentSnapshot, UpdateData, DocumentData } from "firebase-admin/firestore";

// Read, decide, write - without a transaction: the write lands only if the document is still the one that was read
// (Firestore's lastUpdateTime precondition). Without it, two people acting on one request silently overwrite each other.
export const CHANGED_MESSAGE = "This request changed while you were working on it. Refresh and try again.";

export class DocumentChangedError extends Error {
  constructor() {
    super(CHANGED_MESSAGE);
    this.name = "DocumentChangedError";
  }
}

export async function updateIfUnchanged(ref: DocumentReference, snap: DocumentSnapshot, data: UpdateData<DocumentData>): Promise<void> {
  try {
    // updateTime is always set on a real existing document; only test fakes leave it out.
    await (snap.updateTime ? ref.update(data, { lastUpdateTime: snap.updateTime }) : ref.update(data));
  } catch (err) {
    // 9 = FAILED_PRECONDITION
    if ((err as { code?: number }).code === 9) throw new DocumentChangedError();
    throw err;
  }
}
