import type { ColorRamp } from "./atlas-surface";

export type SavedRamp = ColorRamp & { name: string };

// A read/write transaction reserves the preset name across tabs and returns the committed list.
export function loadSavedRamps(add?: SavedRamp): Promise<SavedRamp[]> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("GeoStudio-color-ramps", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("ramps", { keyPath: "name" });
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const transaction = db.transaction("ramps", add ? "readwrite" : "readonly");
      const store = transaction.objectStore("ramps");
      if (add) store.add(add);
      const all = store.getAll();
      transaction.oncomplete = () => { db.close(); resolve(all.result as SavedRamp[]); };
      transaction.onabort = () => { db.close(); reject(transaction.error); };
    };
  });
}
