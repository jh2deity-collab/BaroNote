// Offline queue for the phone: recordings wait here in IndexedDB until they are uploaded.
// Blobs are too large for localStorage, so IndexedDB is used.

export interface PendingRecording {
  client_ref: string;
  title: string;
  recorded_at: string;
  duration_sec: number;
  filename: string;
  blob: Blob;
  transcript: { speaker_name: string; start_sec: number; end_sec: number; text: string }[];
  attempts: number;
  last_error: string | null;
  /** Set once the desktop server has accepted the recording. Recordings stay on the phone either way. */
  uploaded_at?: string | null;
}

const DB_NAME = "baronote-phone";
const STORE = "recordings";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "client_ref" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const request = run(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

export const phoneStore = {
  put: (item: PendingRecording) => tx("readwrite", (s) => s.put(item)),
  remove: (clientRef: string) => tx("readwrite", (s) => s.delete(clientRef)),
  get: (clientRef: string) => tx<PendingRecording | undefined>("readonly", (s) => s.get(clientRef)),
  all: async () => {
    const items = await tx<PendingRecording[]>("readonly", (s) => s.getAll());
    return items.sort((a, b) => b.recorded_at.localeCompare(a.recorded_at));
  },
};
