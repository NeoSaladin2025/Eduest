import { createClient } from '@supabase/supabase-js';
import {
  PublishedTextbook,
  PublishedTextbookItem,
  PublishedTextbookMode,
  PublishedTextbookSourceRef,
} from '@/lib/textbookPublishTypes';
import { Textbook, TextbookItem, TextbookUnit } from '@/lib/textbookTypes';
import { getMaxDepthOfUnits, normalizeTextbookUnits } from '@/lib/textbookTreeUtils';
import {
  IncomingMergeUnit,
  bankSubtreeToIncoming,
  computeAdditiveTreeUpsert,
  refreshPublishedItemMeta,
} from '@/lib/textbookDiffUtils';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

export interface PublishedSyncSummary {
  publishedTextbookId: string;
  publishedTitle: string;
  publishMode: PublishedTextbookMode;
  addedUnitsCount: number;
  matchedUnitsCount: number;
  addedItemCount: number;
  skippedExistingCount: number;
  updatedMetaCount: number;
  totalBeforeItemCount: number;
  totalAfterItemCount: number;
  assignedStudentCount: number;
  inChoiceBankCount: number;
  missingChoiceBankCount: number;
  addedItemNamesPreview: string[];
}

export interface PublishedBookRowLike {
  id: string;
  title: string;
  description?: string | null;
  grade_tag?: string | null;
  publish_mode?: string | null;
  source_books?: PublishedTextbookSourceRef[] | null;
  units?: TextbookUnit[] | null;
  items?: PublishedTextbookItem[] | null;
  unit_count?: number | null;
  item_count?: number | null;
  max_depth?: number | null;
  created_at: string;
  updated_at: string;
}

export function mapPublishedBookRow(row: PublishedBookRowLike, includeItems: boolean): PublishedTextbook {
  const units = Array.isArray(row.units) ? row.units : [];
  const items = Array.isArray(row.items) ? row.items : [];
  return {
    id: row.id,
    title: row.title,
    description: row.description || '',
    grade_tag: row.grade_tag || '공통',
    publish_mode: (row.publish_mode || 'selective') as PublishedTextbookMode,
    source_books: Array.isArray(row.source_books) ? row.source_books : [],
    units,
    items: includeItems ? items : [],
    unit_count: typeof row.unit_count === 'number' ? row.unit_count : units.length,
    item_count: typeof row.item_count === 'number' ? row.item_count : items.length,
    max_depth: typeof row.max_depth === 'number' ? row.max_depth : 2,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export async function loadBankTextbookAndItemsServer(sourceBookId: string): Promise<{
  book: Textbook | null;
  items: TextbookItem[];
}> {
  const [{ data: listRow }, { data: itemsRow }] = await Promise.all([
    supabase
      .from('exam_library')
      .select('file_data')
      .eq('drive_id', 'textbook_builder_list_data')
      .maybeSingle(),
    supabase
      .from('exam_library')
      .select('file_data')
      .eq('drive_id', 'textbook_builder_items_data')
      .maybeSingle(),
  ]);

  let books: Textbook[] = [];
  let allItems: TextbookItem[] = [];
  try {
    if (listRow?.file_data) {
      const parsed = JSON.parse(listRow.file_data);
      if (Array.isArray(parsed.textbooks)) books = parsed.textbooks;
    }
  } catch {
    books = [];
  }
  try {
    if (itemsRow?.file_data) {
      const parsed = JSON.parse(itemsRow.file_data);
      if (Array.isArray(parsed.items)) allItems = parsed.items;
    }
  } catch {
    allItems = [];
  }

  const book = books.find((b) => b.id === sourceBookId) || null;
  const items = book ? allItems.filter((i) => i.textbook_id === sourceBookId) : [];
  return { book, items };
}

export async function computePublishedSyncPlanServer(params: {
  publishedTextbookId: string;
  sourceBookId?: string | null;
  rawIncomingUnits?: IncomingMergeUnit[] | null;
  rawIncomingSourceBooks?: PublishedTextbookSourceRef[] | null;
}) {
  const { publishedTextbookId, sourceBookId, rawIncomingUnits, rawIncomingSourceBooks } = params;

  const { data: prev, error: fErr } = await supabase
    .from('published_textbooks')
    .select('*')
    .eq('id', publishedTextbookId)
    .maybeSingle();

  if (fErr) throw new Error(`교재 조회 실패: ${fErr.message}`);
  if (!prev) {
    return { notFound: true as const };
  }

  let incomingUnits: IncomingMergeUnit[] = Array.isArray(rawIncomingUnits) ? rawIncomingUnits : [];
  const resolvedSourceBooks: PublishedTextbookSourceRef[] = Array.isArray(rawIncomingSourceBooks)
    ? rawIncomingSourceBooks
    : [];

  if (incomingUnits.length === 0) {
    const targetSourceIds = sourceBookId
      ? [sourceBookId]
      : Array.isArray(prev.source_books)
      ? prev.source_books.map((s: PublishedTextbookSourceRef) => s.id).filter(Boolean)
      : [];

    if (targetSourceIds.length === 0) {
      throw new Error('비교할 원본 교재 DB 정보가 없습니다.');
    }

    const collectedUnits: IncomingMergeUnit[] = [];
    for (const sbId of targetSourceIds) {
      const { book, items } = await loadBankTextbookAndItemsServer(sbId);
      if (!book) continue;
      const bankUnits = normalizeTextbookUnits(book);
      collectedUnits.push(...bankSubtreeToIncoming(book, bankUnits, items));
      if (!resolvedSourceBooks.some((s) => s.id === book.id)) {
        resolvedSourceBooks.push({ id: book.id, name: book.name, grade: book.grade });
      }
    }
    incomingUnits = collectedUnits;
  }

  const prevUnits: TextbookUnit[] = Array.isArray(prev.units) ? prev.units : [];
  const prevItems: PublishedTextbookItem[] = Array.isArray(prev.items) ? prev.items : [];
  const now = new Date().toISOString();

  const mergeResult = computeAdditiveTreeUpsert<PublishedTextbookItem>({
    textbookId: prev.id,
    existingUnits: prevUnits,
    existingItems: prevItems,
    incomingUnits,
    getItemUnitId: (item) => item.unit_id,
    makeUnitId: (depth) =>
      `pu_${Date.now()}_${depth}_${Math.random().toString(36).substring(2, 6)}`,
    buildNewItem: (raw, ctx) => ({
      id: `pti_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      published_textbook_id: prev.id,
      unit_id: ctx.unitId,
      unit_code: ctx.unitCode,
      drive_id: raw.drive_id,
      name: raw.name,
      display_name: raw.display_name || null,
      question_number: raw.question_number ?? null,
      question_image_drive_id: raw.question_image_drive_id || null,
      folder_name: raw.folder_name || null,
      folder_path: raw.folder_path || null,
      source_book_id: raw.source_book_id || sourceBookId || null,
      source_book_name: raw.source_book_name || null,
      source_unit_name: raw.source_unit_name || null,
      order_index: ctx.orderIndex,
    }),
    refreshItemLocation: (existing, ctx, incomingMatch) =>
      refreshPublishedItemMeta(
        existing,
        { unitId: ctx.unitId, unitCode: ctx.unitCode, orderIndex: ctx.orderIndex },
        incomingMatch
      ),
  });

  const addedDriveIds = mergeResult.addedItems.map((i) => i.drive_id).filter(Boolean);
  const [{ count: assignedStudentCount }, choiceBankRes] = await Promise.all([
    supabase
      .from('textbook_assignments')
      .select('id', { count: 'exact', head: true })
      .eq('published_textbook_id', prev.id),
    addedDriveIds.length > 0
      ? supabase
          .from('question_choice_bank')
          .select('drive_id')
          .in('drive_id', addedDriveIds)
      : Promise.resolve({ data: [] as { drive_id: string }[] }),
  ]);

  const choiceBankSet = new Set(
    ((choiceBankRes as { data?: { drive_id: string }[] | null })?.data || []).map((r) => r.drive_id)
  );
  const inChoiceBankCount = addedDriveIds.filter((id) => choiceBankSet.has(id)).length;
  const missingChoiceBankCount = addedDriveIds.length - inChoiceBankCount;

  const mergedSourceBooks: PublishedTextbookSourceRef[] = Array.isArray(prev.source_books)
    ? [...prev.source_books]
    : [];
  for (const sb of resolvedSourceBooks) {
    if (sb?.id && !mergedSourceBooks.some((p) => p.id === sb.id)) {
      mergedSourceBooks.push(sb);
    }
  }

  const summary: PublishedSyncSummary = {
    publishedTextbookId: prev.id,
    publishedTitle: prev.title,
    publishMode: (prev.publish_mode || 'selective') as PublishedTextbookMode,
    addedUnitsCount: mergeResult.addedUnitsCount,
    matchedUnitsCount: mergeResult.matchedUnitsCount,
    addedItemCount: mergeResult.addedItems.length,
    skippedExistingCount: mergeResult.skippedExistingCount,
    updatedMetaCount: mergeResult.updatedMetaCount,
    totalBeforeItemCount: prevItems.length,
    totalAfterItemCount: mergeResult.mergedItems.length,
    assignedStudentCount: assignedStudentCount || 0,
    inChoiceBankCount,
    missingChoiceBankCount,
    addedItemNamesPreview: mergeResult.addedItems.slice(0, 12).map((i) => i.name),
  };

  return {
    notFound: false as const,
    prev: prev as PublishedBookRowLike,
    now,
    mergeResult,
    mergedSourceBooks,
    summary,
  };
}

export async function executeSyncUpsertPublishedTextbookServer(params: {
  publishedTextbookId: string;
  sourceBookId?: string | null;
  rawIncomingUnits?: IncomingMergeUnit[] | null;
  rawIncomingSourceBooks?: PublishedTextbookSourceRef[] | null;
}) {
  const plan = await computePublishedSyncPlanServer(params);
  if (plan.notFound) {
    return { notFound: true as const };
  }

  const nextMode: PublishedTextbookMode =
    plan.mergedSourceBooks.length > 1
      ? 'mixed'
      : ((plan.prev.publish_mode as PublishedTextbookMode) || 'selective');

  const patch = {
    units: plan.mergeResult.mergedUnits,
    items: plan.mergeResult.mergedItems,
    unit_count: plan.mergeResult.mergedUnits.length,
    item_count: plan.mergeResult.mergedItems.length,
    max_depth: getMaxDepthOfUnits(plan.mergeResult.mergedUnits),
    source_books: plan.mergedSourceBooks,
    publish_mode: nextMode,
    updated_at: plan.now,
  };

  const { data: updatedRow, error: uErr } = await supabase
    .from('published_textbooks')
    .update(patch)
    .eq('id', params.publishedTextbookId)
    .select('*')
    .single();

  if (uErr) throw new Error(`실전 교재 업서트 실패: ${uErr.message}`);

  return {
    notFound: false as const,
    textbook: mapPublishedBookRow(updatedRow as PublishedBookRowLike, true),
    summary: plan.summary,
  };
}

/**
 * 교재 DB 업서트 후 해당 DB를 `full`(DB 통째로) 모드로 사용 중인 실전 교재들에 추가분을 자동 연쇄 업서트합니다.
 * `selective` / `mixed` 교재는 의도치 않은 단원 추가를 막기 위해 자동 반영하지 않고 목록만 반환합니다.
 */
export async function cascadeUpsertFullPublishedBooksForSourceBook(params: {
  sourceBook: Textbook;
  sourceBookItems: TextbookItem[];
}): Promise<{
  cascadedBooks: PublishedTextbook[];
  cascadedSummaries: PublishedSyncSummary[];
  skippedNonFullBooks: Array<{ id: string; title: string; publish_mode: string }>;
}> {
  const { sourceBook, sourceBookItems } = params;

  const { data: allPubs, error } = await supabase
    .from('published_textbooks')
    .select('id, title, publish_mode, source_books');

  if (error || !Array.isArray(allPubs)) {
    return { cascadedBooks: [], cascadedSummaries: [], skippedNonFullBooks: [] };
  }

  const linked = allPubs.filter(
    (pb) =>
      Array.isArray(pb.source_books) &&
      pb.source_books.some((sb: PublishedTextbookSourceRef) => sb?.id === sourceBook.id)
  );

  if (linked.length === 0) {
    return { cascadedBooks: [], cascadedSummaries: [], skippedNonFullBooks: [] };
  }

  const bankUnits = normalizeTextbookUnits(sourceBook);
  const incomingUnits = bankSubtreeToIncoming(sourceBook, bankUnits, sourceBookItems);
  const sourceRefs: PublishedTextbookSourceRef[] = [
    { id: sourceBook.id, name: sourceBook.name, grade: sourceBook.grade },
  ];

  const cascadedBooks: PublishedTextbook[] = [];
  const cascadedSummaries: PublishedSyncSummary[] = [];
  const skippedNonFullBooks: Array<{ id: string; title: string; publish_mode: string }> = [];

  for (const pb of linked) {
    if (pb.publish_mode !== 'full') {
      skippedNonFullBooks.push({
        id: pb.id,
        title: pb.title,
        publish_mode: String(pb.publish_mode || 'selective'),
      });
      continue;
    }

    const plan = await computePublishedSyncPlanServer({
      publishedTextbookId: pb.id,
      sourceBookId: sourceBook.id,
      rawIncomingUnits: incomingUnits,
      rawIncomingSourceBooks: sourceRefs,
    });

    if (plan.notFound) continue;
    if (
      plan.summary.addedUnitsCount === 0 &&
      plan.summary.addedItemCount === 0 &&
      plan.summary.updatedMetaCount === 0
    ) {
      continue;
    }

    const execRes = await executeSyncUpsertPublishedTextbookServer({
      publishedTextbookId: pb.id,
      sourceBookId: sourceBook.id,
      rawIncomingUnits: incomingUnits,
      rawIncomingSourceBooks: sourceRefs,
    });

    if (!execRes.notFound) {
      cascadedBooks.push(execRes.textbook);
      cascadedSummaries.push(execRes.summary);
    }
  }

  return { cascadedBooks, cascadedSummaries, skippedNonFullBooks };
}
