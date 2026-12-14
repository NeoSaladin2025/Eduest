import { PublishedTextbook, StudentQuestionStatClient, TextbookAssignment } from './textbookPublishTypes';

export interface CachedStudentAnalyticsEntry {
  studentId: string;
  textbooks: PublishedTextbook[];
  assignments: TextbookAssignment[];
  records: Record<string, StudentQuestionStatClient>;
  lastEventAt: string | null;
  syncedAt: string;
}

const DB_NAME = 'eduest_teacher_analytics_cache_v1';
const STORE_NAME = 'student_analytics';
const MAX_CACHED_STUDENTS = 50;

const memoryCache = new Map<string, CachedStudentAnalyticsEntry>();

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'studentId' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function getCachedStudentAnalytics(
  studentId: string
): Promise<CachedStudentAnalyticsEntry | null> {
  if (!studentId) return null;
  const mem = memoryCache.get(studentId);
  if (mem) return mem;

  const db = await openCacheDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(studentId);
      req.onsuccess = () => {
        const val = req.result as CachedStudentAnalyticsEntry | undefined;
        if (val) {
          memoryCache.set(studentId, val);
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
  memoryCache.set(entry.studentId, entry);

  const db = await openCacheDb();
  if (!db) return;

  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });

    // LRU 정리: 최대 50명까지만 로컬 유지
    const allEntries = await new Promise<CachedStudentAnalyticsEntry[]>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => resolve((req.result as CachedStudentAnalyticsEntry[]) || []);
      req.onerror = () => resolve([]);
    });

    if (allEntries.length > MAX_CACHED_STUDENTS) {
      const sorted = [...allEntries].sort((a, b) =>
        (a.syncedAt || '').localeCompare(b.syncedAt || '')
      );
      const toDelete = sorted.slice(0, allEntries.length - MAX_CACHED_STUDENTS);
      const txDel = db.transaction(STORE_NAME, 'readwrite');
      const storeDel = txDel.objectStore(STORE_NAME);
      toDelete.forEach((item) => {
        storeDel.delete(item.studentId);
        memoryCache.delete(item.studentId);
      });
    }
  } catch {
    // ignore cache write errors
  }
}
