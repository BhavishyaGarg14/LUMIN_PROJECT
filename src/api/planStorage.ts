import type { Extraction } from "../spatial/extraction";

const databaseName = "lumin-floor-plans";
const storeName = "plans";
const databaseVersion = 1;

export interface SavedPlan {
  id: string;
  name: string;
  image: Blob;
  extraction: Extraction;
  referenceId: string;
  updatedAt: number;
}

export type SavedPlanSummary = Pick<SavedPlan, "id" | "name" | "updatedAt">;

let databasePromise: Promise<IDBDatabase> | undefined;

function openDatabase(): Promise<IDBDatabase> {
  if (!globalThis.indexedDB) throw new Error("This browser does not support local plan storage.");
  if (databasePromise) return databasePromise;
  const opening = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(databaseName, databaseVersion);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(storeName)) {
        request.result.createObjectStore(storeName, { keyPath: "id" });
      }
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => {
        request.result.close();
        databasePromise = undefined;
      };
      resolve(request.result);
    };
    request.onerror = () => reject(request.error ?? new Error("Could not open local plan storage."));
    request.onblocked = () => reject(new Error("Local plan storage is busy in another tab."));
  });
  const cached = opening.catch((error: unknown) => {
    databasePromise = undefined;
    throw error;
  });
  databasePromise = cached;
  return cached;
}

async function transact<T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(storeName, mode);
    const request = operation(transaction.objectStore(storeName));
    let result: T;
    request.onsuccess = () => { result = request.result; };
    request.onerror = () => reject(request.error ?? new Error("Could not read local plan storage."));
    transaction.oncomplete = () => resolve(result);
    transaction.onerror = () => reject(transaction.error ?? new Error("Could not complete local plan storage."));
    transaction.onabort = () => reject(transaction.error ?? new Error("Local plan storage was interrupted."));
  });
}

export async function listSavedPlans(): Promise<SavedPlanSummary[]> {
  const plans = await transact<SavedPlan[]>("readonly", (store) => store.getAll());
  return plans.map(({ id, name, updatedAt }) => ({ id, name, updatedAt }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getSavedPlan(id: string): Promise<SavedPlan> {
  const plan = await transact<SavedPlan | undefined>("readonly", (store) => store.get(id));
  if (!plan) throw new Error("This saved floor plan is no longer available.");
  return plan;
}

export async function saveNewPlan(
  name: string,
  image: Blob,
  extraction: Extraction,
  referenceId: string,
): Promise<SavedPlan> {
  const plan = { id: crypto.randomUUID(), name, image, extraction, referenceId, updatedAt: Date.now() };
  await transact<IDBValidKey>("readwrite", (store) => store.add(plan));
  return plan;
}

export async function updateSavedPlan(
  id: string,
  name: string,
  image: Blob,
  extraction: Extraction,
  referenceId: string,
): Promise<SavedPlan> {
  const plan = { id, name, image, extraction, referenceId, updatedAt: Date.now() };
  await transact<IDBValidKey>("readwrite", (store) => store.put(plan));
  return plan;
}
