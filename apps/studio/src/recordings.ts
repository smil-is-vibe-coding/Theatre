/* Keeps recorded lines in the browser, so that reloading the page doesn't record them again. */

const DATABASE = "theatre";
const STORE = "recordings";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open storage"));
  });
}

async function run<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const database = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = action(database.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("Could not use storage"));
    });
  } finally {
    database.close();
  }
}

/** Finds a saved WAV file. If the browser blocks storage, nothing is ever found. */
export async function findRecording(key: string): Promise<ArrayBuffer | undefined> {
  try {
    const found: unknown = await run("readonly", (store) => store.get(key));
    return found instanceof ArrayBuffer ? found : undefined;
  } catch {
    return undefined;
  }
}

export async function saveRecording(key: string, wav: ArrayBuffer): Promise<void> {
  try {
    await run("readwrite", (store) => store.put(wav, key));
  } catch {
    // Storage is full or blocked. The server still has its own copy.
  }
}
