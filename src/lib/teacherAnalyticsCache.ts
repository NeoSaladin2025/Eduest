import {
  PublishedTextbook,
  StudentQuestionStatClient,
  TeacherWorksheetSummary,
  TextbookAssignment,
} from './textbookPublishTypes';

export interface CachedBookRef {
  id: string;
  updated_at: string;
}

export interface CachedStudentAnalyticsEntry {
  studentId: string;
  bookRefs: CachedBookRef[];
  assignments: TextbookAssignment[];
  records: Record<string, StudentQuestionStatClient>;
  worksheets: TeacherWorksheetSummary[];
  lastEventAt: string | null;
  syncedAt: string;
}

const DB_NAME = 'eduest_teacher_analytics_cache_v2';
const STUDENT_STORE = 'student_analytics';
const BOOK_STORE = 'textbooks';
const MAX_CACHED_STUDENTS = 50;
const MAX_CACHED_BOOKS = 40;

const studentMemCache = new Map<string, CachedStudentAnalyticsEntry>();
const bookMemCache = new Map<string, PublishedTextbook>();

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STUDENT_STORE)) {
          db.createObjectStore(STUDENT_STORE, { keyPath: 'studentId' });
        }
        if (!db.objectStoreNames.contains(BOOK_STORE)) {
          db.createObjectStore(BOOK_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function getCachedTextbooksByIds(
  bookIds: string[]
): Promise<Map<string, PublishedTextbook>> {
  const result = new Map<string, PublishedTextbook>();
  if (!bookIds.length) return result;

  const missingIds: string[] = [];
  for (const id of bookIds) {
    const mem = bookMemCache.get(id);
    if (mem) result.set(id, mem);
    else missingIds.push(id);
  }
  if (missingIds.length === 0) return result;

  const db = await openCacheDb();
  if (!db) return result;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(BOOK_STORE, 'readonly');
      const store = tx.objectStore(BOOK_STORE);
      let remaining = missingIds.length;
      for (const id of missingIds) {
        const req = store.get(id);
        req.onsuccess = () => {
          const val = req.result as PublishedTextbook | undefined;
          if (val && Array.isArray(val.items)) {
            bookMemCache.set(id, val);
            result.set(id, val);
          }
          if (--remaining === 0) resolve();
        };
        req.onerror = () => {
          if (--remaining === 0) resolve();
        };
      }
    } catch {
      resolve();
    }
  });

  return result;
}

export async function getAllCachedBookVersions(): Promise<CachedBookRef[]> {
  const refs = new Map<string, string>();
  bookMemCache.forEach((b, id) => {
    if (b?.updated_at) refs.set(id, b.updated_at);
  });

  const db = await openCacheDb();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(BOOK_STORE, 'readonly');
        const store = tx.objectStore(BOOK_STORE);
        const req = store.getAll();
        req.onsuccess = () => {
          const list = (req.result as PublishedTextbook[]) || [];
          for (const b of list) {
            if (b?.id && b?.updated_at && !refs.has(b.id)) {
              bookMemCache.set(b.id, b);
              refs.set(b.id, b.updated_at);
            }
          }
          resolve();
        };
        req.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  return Array.from(refs.entries()).map(([id, updated_at]) => ({ id, updated_at }));
}

export async function setCachedTextbooks(books: PublishedTextbook[]): Promise<void> {
  if (!books.length) return;
  for (const b of books) {
    if (b?.id) bookMemCache.set(b.id, b);
  }

  const db = await openCacheDb();
  if (!db) return;

  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(BOOK_STORE, 'readwrite');
      const store = tx.objectStore(BOOK_STORE);
      for (const b of books) {
        if (b?.id) store.put(b);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });

    const allBooks = await new Promise<PublishedTextbook[]>((resolve) => {
      const tx = db.transaction(BOOK_STORE, 'readonly');
      const store = tx.objectStore(BOOK_STORE);
      const req = store.getAll();
      req.onsuccess = () => resolve((req.result as PublishedTextbook[]) || []);
      req.onerror = () => resolve([]);
    });

    if (allBooks.length > MAX_CACHED_BOOKS) {
      const sorted = [...allBooks].sort((a, b) =>
        (a.updated_at || '').localeCompare(b.updated_at || '')
      );
      const toDelete = sorted.slice(0, allBooks.length - MAX_CACHED_BOOKS);
      const txDel = db.transaction(BOOK_STORE, 'readwrite');
      const storeDel = txDel.objectStore(BOOK_STORE);
      toDelete.forEach((b) => {
        storeDel.delete(b.id);
        bookMemCache.delete(b.id);
      });
    }
  } catch {
    // ignore cache write errors
  }
}

export async function getCachedStudentAnalytics(
  studentId: string
): Promise<CachedStudentAnalyticsEntry | null> {
  if (!studentId) return null;
  const mem = studentMemCache.get(studentId);
  if (mem) return mem;

  const db = await openCacheDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STUDENT_STORE, 'readonly');
      const store = tx.objectStore(STUDENT_STORE);
      const req = store.get(studentId);
      req.onsuccess = () => {
        const val = req.result as CachedStudentAnalyticsEntry | undefined;
        if (val) {
          studentMemCache.set(studentId, val);
          resolve(val);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function setCachedStudentAnalytics(
  entry: CachedStudentAnalyticsEntry
): Promise<void> {
  if (!entry?.studentId) return;
  studentMemCache.set(entry.studentId, entry);

  const db = await openCacheDb();
  if (!db) return;

  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STUDENT_STORE, 'readwrite');
      const store = tx.objectStore(STUDENT_STORE);
      store.put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });

    const allEntries = await new Promise<CachedStudentAnalyticsEntry[]>((resolve) => {
      const tx = db.transaction(STUDENT_STORE, 'readonly');
      const store = tx.objectStore(STUDENT_STORE);
      const req = store.getAll();
      req.onsuccess = () => resolve((req.result as CachedStudentAnalyticsEntry[]) || []);
      req.onerror = () => resolve([]);
    });

    if (allEntries.length > MAX_CACHED_STUDENTS) {
      const sorted = [...allEntries].sort((a, b) =>
        (a.syncedAt || '').localeCompare(b.syncedAt || '')
      );
      const toDelete = sorted.slice(0, allEntries.length - MAX_CACHED_STUDENTS);
      const txDel = db.transaction(STUDENT_STORE, 'readwrite');
      const storeDel = txDel.objectStore(STUDENT_STORE);
      toDelete.forEach((item) => {
        storeDel.delete(item.studentId);
        studentMemCache.delete(item.studentId);
      });
    }
  } catch {
    // ignore cache write errors
  }
}

export function patchCachedStudentQuestionDetail(
  studentId: string,
  canonicalKey: string,
  detail: StudentQuestionStatClient
): void {
  const existing = studentMemCache.get(studentId);
  if (!existing) return;
  const updated: CachedStudentAnalyticsEntry = {
    ...existing,
    records: {
      ...existing.records,
      [canonicalKey]: detail,
    },
  };
  void setCachedStudentAnalytics(updated);
}
