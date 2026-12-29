/**
 * Minimal IndexedDB binary blob store for persisting SQLite-WASM database files
 * (`config.db`, `freetab.db`, `company-*.db`) when OPFS `opfs-sahpool` is unavailable.
 */

const DB_NAME = "libreconta-sqlite-v1";
const STORE_NAME = "dbs";

export class IdbBlobStore {
  private constructor(private readonly db: IDBDatabase) {}

  static async open(): Promise<IdbBlobStore | null> {
    if (typeof indexedDB === "undefined") return null;
    try {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const d = req.result;
          if (!d.objectStoreNames.contains(STORE_NAME)) {
            d.createObjectStore(STORE_NAME);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error("IndexedDB open failed"));
      });
      return new IdbBlobStore(db);
    } catch (err) {
      console.warn("[LibreConta] IndexedDB unavailable:", err);
      return null;
    }
  }

  async loadAll(): Promise<Map<string, Uint8Array>> {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const out = new Map<string, Uint8Array>();
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          const key = String(cursor.key);
          const val = cursor.value;
          if (val instanceof Uint8Array) {
            out.set(key, val);
          } else if (val instanceof ArrayBuffer) {
            out.set(key, new Uint8Array(val));
          }
          cursor.continue();
        } else {
          resolve(out);
        }
      };
      req.onerror = () => reject(req.error ?? new Error("IndexedDB read failed"));
    });
  }

  async saveBatch(entries: ReadonlyArray<readonly [string, Uint8Array]>): Promise<void> {
    if (entries.length === 0) return;
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      for (const [key, bytes] of entries) {
        store.put(bytes, key);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB write failed"));
      tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
    });
  }

  close(): void {
    this.db.close();
  }
}
