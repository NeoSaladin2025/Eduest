import {
  AutoDraftUnit,
  AutoFilePayload,
  AutoStructureAnalysis,
  getItemResolvedUnitId,
  normalizeTextbookUnits,
  recomputeUnitCodes,
} from './textbookTreeUtils';
import { PublishedTextbook, PublishedTextbookItem } from './textbookPublishTypes';
import { Textbook, TextbookItem, TextbookUnit } from './textbookTypes';

export interface IncomingMergeItem {
  drive_id: string;
  name: string;
  display_name?: string | null;
  folder_name?: string | null;
  folder_path?: string | null;
  folder_id?: string | null;
  question_number?: number | null;
  question_image_drive_id?: string | null;
  source_book_id?: string | null;
  source_book_name?: string | null;
  source_unit_name?: string | null;
}

export interface IncomingMergeUnit {
  tempKey: string;
  name: string;
  sourceFolderId?: string | null;
  items: IncomingMergeItem[];
  children: IncomingMergeUnit[];
}

export type UnitDiffStatus = 'unchanged' | 'partial' | 'new';

export interface UnitDiffSummary {
  status: UnitDiffStatus;
  existingUnitId?: string;
  existingItemCount: number;
  newItemCount: number;
}

export interface AutoDraftDiffReport {
  matchedBook: Textbook;
  matchedUnitCount: number;
  newUnitCount: number;
  existingItemCount: number;
  newItemCount: number;
  orphanExistingItemCount: number;
  newDriveIds: Set<string>;
  unitDiffByTempId: Map<string, UnitDiffSummary>;
}

export interface AdditiveUpsertResult<TItem extends { id: string; drive_id: string; order_index: number }> {
  mergedUnits: TextbookUnit[];
  mergedItems: TItem[];
  addedUnitsCount: number;
  matchedUnitsCount: number;
  addedItems: TItem[];
  skippedExistingCount: number;
  updatedMetaCount: number;
}

/**
 * 단원명 비교를 위한 정규화 문자열 (공백/대소문자 차이 흡수)
 */
export function normalizeUnitNameKey(name: string): string {
  return String(name || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/**
 * 교재명 비교용 정규화 (학년 접두사 `[고1]` 등 제거)
 */
export function normalizeBookTitleKey(name: string): string {
  return String(name || '')
    .replace(/^\[[^\]]+\]\s*/, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/**
 * 같은 부모 계층의 기존 단원 목록에서 원천 폴더 ID 또는 단원명으로 매칭 단원을 찾습니다.
 */
function findMatchingSiblingUnit(
  siblings: TextbookUnit[],
  incoming: Pick<IncomingMergeUnit, 'name' | 'sourceFolderId'>,
  usedUnitIds: Set<string>
): TextbookUnit | undefined {
  if (incoming.sourceFolderId) {
    const byFolder = siblings.find(
      (u) => !usedUnitIds.has(u.id) && u.source_folder_id === incoming.sourceFolderId
    );
    if (byFolder) return byFolder;
  }
  const targetName = normalizeUnitNameKey(incoming.name);
  return siblings.find(
    (u) => !usedUnitIds.has(u.id) && normalizeUnitNameKey(u.name) === targetName
  );
}

/**
 * 원천 폴더 분석 결과(`autoAnalysis`)와 일치하는 기존 교재 DB 후보를 우선순위 순으로 반환합니다.
 */
export function findMatchingTextbooksForAutoSelection(
  textbooks: Textbook[],
  analysis: Pick<AutoStructureAnalysis, 'rootFolderId' | 'rootFolderName' | 'suggestedBookName'>,
  grade: string
): Textbook[] {
  const scored: { book: Textbook; score: number }[] = [];
  const targetFolderKey = normalizeBookTitleKey(analysis.rootFolderName || '');
  const targetSuggestedKey = normalizeBookTitleKey(analysis.suggestedBookName || '');

  for (const tb of textbooks) {
    if (grade && grade !== 'ALL' && tb.grade !== grade) continue;
    let score = 0;
    if (analysis.rootFolderId && tb.source_root_folder_id === analysis.rootFolderId) {
      score += 100;
    }
    if (
      analysis.rootFolderName &&
      tb.source_root_folder_name &&
      normalizeBookTitleKey(tb.source_root_folder_name) === targetFolderKey
    ) {
      score += 40;
    }
    const tbKey = normalizeBookTitleKey(tb.name);
    if (tbKey && (tbKey === targetSuggestedKey || (targetFolderKey && tbKey === targetFolderKey))) {
      score += 30;
    }
    if (score > 0) {
      scored.push({ book: tb, score });
    }
  }

  return scored
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return (b.book.updated_at || '').localeCompare(a.book.updated_at || '');
    })
    .map((s) => s.book);
}

/**
 * AutoDraftUnit[] 트리를 공통 병합 입력 형태로 변환합니다.
 */
export function autoDraftUnitsToIncoming(draftUnits: AutoDraftUnit[]): IncomingMergeUnit[] {
  return (draftUnits || []).map((u) => ({
    tempKey: u.tempId,
    name: u.name,
    sourceFolderId: u.sourceFolderId || null,
    items: (u.items || []).map((it: AutoFilePayload) => ({
      drive_id: it.drive_id,
      name: it.name,
      display_name: it.display_name || null,
      folder_name: it.folder_name || null,
      folder_path: it.folder_path || null,
      folder_id: it.folder_id || null,
      question_number: it.question_number ?? null,
      question_image_drive_id: it.question_image_drive_id || null,
    })),
    children: autoDraftUnitsToIncoming(u.children || []),
  }));
}

/**
 * 원천 교재 DB의 TextbookUnit[] + TextbookItem[] 를 실전 교재 병합 입력 형태로 변환합니다.
 */
export function bankSubtreeToIncoming(
  sourceBook: Pick<Textbook, 'id' | 'name'>,
  units: TextbookUnit[],
  items: TextbookItem[],
  options?: {
    isUnitIncluded?: (u: TextbookUnit) => boolean;
    isItemIncluded?: (item: TextbookItem) => boolean;
  }
): IncomingMergeUnit[] {
  const itemsByUnit = new Map<string, TextbookItem[]>();
  for (const item of items) {
    if (options?.isItemIncluded && !options.isItemIncluded(item)) continue;
    const uId = getItemResolvedUnitId(item);
    const list = itemsByUnit.get(uId) || [];
    list.push(item);
    itemsByUnit.set(uId, list);
  }

  function convert(nodes: TextbookUnit[]): IncomingMergeUnit[] {
    const out: IncomingMergeUnit[] = [];
    for (const u of nodes) {
      if (options?.isUnitIncluded && !options.isUnitIncluded(u)) continue;
      const direct = (itemsByUnit.get(u.id) || [])
        .slice()
        .sort((a, b) => (a.order_index || 0) - (b.order_index || 0));

      out.push({
        tempKey: u.id,
        name: u.name,
        sourceFolderId: u.source_folder_id || null,
        items: direct.map((raw) => ({
          drive_id: raw.drive_id,
          name: raw.name,
          display_name: raw.display_name || null,
          folder_name: raw.folder_name || null,
          folder_path: raw.folder_path || null,
          folder_id: raw.folder_id || null,
          question_number: raw.question_number ?? null,
          question_image_drive_id: raw.question_image_drive_id || null,
          source_book_id: sourceBook.id,
          source_book_name: sourceBook.name,
          source_unit_name: u.name,
        })),
        children: convert(u.children || []),
      });
    }
    return out;
  }

  return convert(units);
}

/**
 * 좌측 자동 선택(`autoAnalysis`)과 기존 교재 DB(`matchedBook`)를 비교한 미리보기 diff 리포트를 생성합니다.
 */
export function computeAutoDraftDiffReport(
  analysis: AutoStructureAnalysis,
  matchedBook: Textbook,
  bookItems: TextbookItem[]
): AutoDraftDiffReport {
  const existingUnits = normalizeTextbookUnits(matchedBook);
  const existingDriveIds = new Set(bookItems.map((i) => i.drive_id));
  const incomingDriveIds = new Set<string>();
  const newDriveIds = new Set<string>();
  const unitDiffByTempId = new Map<string, UnitDiffSummary>();

  let matchedUnitCount = 0;
  let newUnitCount = 0;
  let existingItemCount = 0;
  let newItemCount = 0;

  function walkDraft(
    draftNodes: AutoDraftUnit[],
    existingSiblings: TextbookUnit[]
  ): { newCount: number; existingCount: number } {
    const usedIds = new Set<string>();
    let accNew = 0;
    let accExisting = 0;

    for (const draft of draftNodes) {
      const matched = findMatchingSiblingUnit(
        existingSiblings,
        { name: draft.name, sourceFolderId: draft.sourceFolderId },
        usedIds
      );
      if (matched) usedIds.add(matched.id);

      let directNew = 0;
      let directExisting = 0;
      for (const item of draft.items || []) {
        incomingDriveIds.add(item.drive_id);
        if (existingDriveIds.has(item.drive_id)) {
          directExisting += 1;
        } else {
          directNew += 1;
          newDriveIds.add(item.drive_id);
        }
      }

      const childStats = walkDraft(draft.children || [], matched?.children || []);
      const subtreeNew = directNew + childStats.newCount;
      const subtreeExisting = directExisting + childStats.existingCount;

      let status: UnitDiffStatus = 'unchanged';
      if (!matched) {
        status = 'new';
        newUnitCount += 1;
      } else {
        matchedUnitCount += 1;
        status = subtreeNew > 0 ? 'partial' : 'unchanged';
      }

      unitDiffByTempId.set(draft.tempId, {
        status,
        existingUnitId: matched?.id,
        existingItemCount: subtreeExisting,
        newItemCount: subtreeNew,
      });

      existingItemCount += directExisting;
      newItemCount += directNew;
      accNew += subtreeNew;
      accExisting += subtreeExisting;
    }

    return { newCount: accNew, existingCount: accExisting };
  }

  walkDraft(analysis.units, existingUnits);

  const orphanExistingItemCount = bookItems.filter((i) => !incomingDriveIds.has(i.drive_id)).length;

  return {
    matchedBook,
    matchedUnitCount,
    newUnitCount,
    existingItemCount,
    newItemCount,
    orphanExistingItemCount,
    newDriveIds,
    unitDiffByTempId,
  };
}

/**
 * 기존 단원 트리 및 문항 목록에 신규 단원/신규 문항만 보존형 업서트(Additive Upsert)로 병합합니다.
 * 기존 단원 ID 및 기존 문항 ID는 그대로 유지하며 `drive_id` 중복을 방지합니다.
 */
export function computeAdditiveTreeUpsert<
  TItem extends {
    id: string;
    drive_id: string;
    order_index: number;
    question_number?: number | null;
    question_image_drive_id?: string | null;
    display_name?: string | null;
    folder_path?: string | null;
  },
>(params: {
  textbookId: string;
  existingUnits: TextbookUnit[];
  existingItems: TItem[];
  incomingUnits: IncomingMergeUnit[];
  getItemUnitId: (item: TItem) => string;
  makeUnitId: (depth: number, indexHint: number) => string;
  buildNewItem: (
    raw: IncomingMergeItem,
    ctx: { unitId: string; unitCode: string; majorUnitId: string; minorUnitId: string; orderIndex: number }
  ) => TItem;
  refreshItemLocation?: (
    existing: TItem,
    ctx: { unitId: string; unitCode: string; majorUnitId: string; minorUnitId: string; orderIndex: number },
    incomingMatch?: IncomingMergeItem
  ) => { item: TItem; metaChanged: boolean };
}): AdditiveUpsertResult<TItem> {
  const {
    textbookId,
    existingUnits,
    existingItems,
    incomingUnits,
    getItemUnitId,
    makeUnitId,
    buildNewItem,
    refreshItemLocation,
  } = params;

  const existingDriveIds = new Set(existingItems.map((i) => i.drive_id));
  const incomingByDriveId = new Map<string, IncomingMergeItem>();
  function indexIncomingItems(nodes: IncomingMergeUnit[]) {
    for (const n of nodes) {
      for (const it of n.items || []) {
        if (!incomingByDriveId.has(it.drive_id)) incomingByDriveId.set(it.drive_id, it);
      }
      if (n.children?.length) indexIncomingItems(n.children);
    }
  }
  indexIncomingItems(incomingUnits);

  const existingItemsByUnit = new Map<string, TItem[]>();
  for (const item of existingItems) {
    const uId = getItemUnitId(item);
    const arr = existingItemsByUnit.get(uId) || [];
    arr.push(item);
    existingItemsByUnit.set(uId, arr);
  }

  let addedUnitsCount = 0;
  let matchedUnitsCount = 0;
  let skippedExistingCount = 0;
  const addedItems: TItem[] = [];
  const pendingNewItemsByUnit = new Map<string, IncomingMergeItem[]>();

  function buildNewSubtree(
    node: IncomingMergeUnit,
    parentId: string | null,
    depth: number
  ): TextbookUnit {
    addedUnitsCount += 1;
    const unitId = makeUnitId(depth, addedUnitsCount);

    const newForThisUnit: IncomingMergeItem[] = [];
    for (const raw of node.items || []) {
      if (existingDriveIds.has(raw.drive_id)) {
        skippedExistingCount += 1;
        continue;
      }
      existingDriveIds.add(raw.drive_id);
      newForThisUnit.push(raw);
    }
    if (newForThisUnit.length > 0) {
      pendingNewItemsByUnit.set(unitId, newForThisUnit);
    }

    return {
      id: unitId,
      textbook_id: textbookId,
      parent_id: parentId,
      name: node.name.trim(),
      depth,
      code: '',
      order_index: 0,
      source_folder_id: node.sourceFolderId || null,
      children: (node.children || []).map((ch) => buildNewSubtree(ch, unitId, depth + 1)),
    };
  }

  function mergeLevel(
    existingSiblings: TextbookUnit[],
    incomingSiblings: IncomingMergeUnit[],
    parentId: string | null,
    depth: number
  ): TextbookUnit[] {
    const usedExistingIds = new Set<string>();
    const existingMatchedIndex = new Map<string, number>();

    // 1. 기존 형제 단원들 보존 및 매칭된 incoming과 재귀 병합
    const updatedExisting = existingSiblings.map((eu) => ({ ...eu }));
    const mergedByExistingId = new Map<string, TextbookUnit>();

    // 매칭 탐색 (incoming 순회 순서대로 anchor 기록)
    const anchoredNewNodes: { afterExistingId: string | null; node: IncomingMergeUnit }[] = [];
    let lastMatchedExistingId: string | null = null;

    for (const inc of incomingSiblings) {
      const matched = findMatchingSiblingUnit(updatedExisting, inc, usedExistingIds);
      if (matched) {
        usedExistingIds.add(matched.id);
        matchedUnitsCount += 1;
        lastMatchedExistingId = matched.id;

        const existingIdx = updatedExisting.findIndex((u) => u.id === matched.id);
        existingMatchedIndex.set(matched.id, existingIdx);

        // 기존 단원에 새 문항만 수집
        const toAdd: IncomingMergeItem[] = [];
        for (const raw of inc.items || []) {
          if (existingDriveIds.has(raw.drive_id)) {
            skippedExistingCount += 1;
            continue;
          }
          existingDriveIds.add(raw.drive_id);
          toAdd.push(raw);
        }
        if (toAdd.length > 0) {
          const prevPending = pendingNewItemsByUnit.get(matched.id) || [];
          pendingNewItemsByUnit.set(matched.id, [...prevPending, ...toAdd]);
        }

        mergedByExistingId.set(matched.id, {
          ...matched,
          source_folder_id: matched.source_folder_id || inc.sourceFolderId || null,
          children: mergeLevel(matched.children || [], inc.children || [], matched.id, depth + 1),
        });
      } else {
        anchoredNewNodes.push({ afterExistingId: lastMatchedExistingId, node: inc });
      }
    }

    // 2. 기존 단원 순서를 유지하면서, 신규 단원을 직전 매칭 단원 바로 뒤에 배치
    const result: TextbookUnit[] = [];
    const leadingNews = anchoredNewNodes
      .filter((a) => a.afterExistingId === null)
      .map((a) => buildNewSubtree(a.node, parentId, depth));
    result.push(...leadingNews);

    for (const eu of updatedExisting) {
      const node = mergedByExistingId.get(eu.id) || {
        ...eu,
        children: mergeLevel(eu.children || [], [], eu.id, depth + 1),
      };
      result.push(node);

      const trailingNews = anchoredNewNodes
        .filter((a) => a.afterExistingId === eu.id)
        .map((a) => buildNewSubtree(a.node, parentId, depth));
      result.push(...trailingNews);
    }

    return result;
  }

  const mergedUnits = recomputeUnitCodes(mergeLevel(existingUnits, incomingUnits, null, 1));

  // 3. 최종 트리 순서대로 unit_code / ancestor major / minor 를 확정하고 각 단원 문항 정렬·재조합
  const finalItems: TItem[] = [];
  let updatedMetaCount = 0;

  function emitItems(
    nodes: TextbookUnit[],
    ancestorMajorId: string | null,
    ancestorMinorId: string | null
  ) {
    for (const u of nodes) {
      const majorId = u.depth === 1 ? u.id : ancestorMajorId || u.id;
      const minorId = u.depth === 2 ? u.id : ancestorMinorId || u.id;
      const ctxBase = {
        unitId: u.id,
        unitCode: u.code,
        majorUnitId: majorId,
        minorUnitId: minorId,
      };

      const existingInUnit = (existingItemsByUnit.get(u.id) || []).slice();
      const pendingRaw = pendingNewItemsByUnit.get(u.id) || [];

      const createdForUnit: TItem[] = pendingRaw.map((raw, idx) => {
        const built = buildNewItem(raw, {
          ...ctxBase,
          orderIndex: existingInUnit.length + idx + 1,
        });
        addedItems.push(built);
        return built;
      });

      // 기존 문항 + 신규 문항 병합 후 question_number 가 모두 있는 경우 번호순 자연 정렬, 아니면 기존 뒤 추가 순서 유지
      const combined = [...existingInUnit, ...createdForUnit];
      const allHaveNum =
        combined.length > 0 &&
        combined.every((it) => it.question_number !== null && it.question_number !== undefined);

      if (allHaveNum) {
        combined.sort((a, b) => (a.question_number || 0) - (b.question_number || 0));
      }

      combined.forEach((it, idx) => {
        const nextOrder = idx + 1;
        if (refreshItemLocation) {
          const refreshed = refreshItemLocation(
            it,
            { ...ctxBase, orderIndex: nextOrder },
            incomingByDriveId.get(it.drive_id)
          );
          if (refreshed.metaChanged) updatedMetaCount += 1;
          finalItems.push(refreshed.item);
        } else {
          finalItems.push({ ...it, order_index: nextOrder });
        }
      });

      if (u.children?.length) {
        emitItems(u.children, majorId, u.depth === 2 ? u.id : ancestorMinorId);
      }
    }
  }

  emitItems(mergedUnits, null, null);

  return {
    mergedUnits,
    mergedItems: finalItems,
    addedUnitsCount,
    matchedUnitsCount,
    addedItems,
    skippedExistingCount,
    updatedMetaCount,
  };
}

/**
 * 특정 교재 DB(`sourceBookId`)를 출처로 포함하는 기존 실전 교재 목록을 찾습니다.
 */
export function findPublishedBooksUsingSourceBook(
  publishedBooks: PublishedTextbook[],
  sourceBookId: string
): PublishedTextbook[] {
  return publishedBooks.filter(
    (pb) =>
      Array.isArray(pb.source_books) &&
      pb.source_books.some((sb) => sb?.id === sourceBookId)
  );
}

/**
 * 실전 교재 아이템 메타 보정 헬퍼 (단원 코드/순서 유지 및 이미지 ID 갱신)
 */
export function refreshPublishedItemMeta(
  existing: PublishedTextbookItem,
  ctx: { unitId: string; unitCode: string; orderIndex: number },
  incoming?: IncomingMergeItem
): { item: PublishedTextbookItem; metaChanged: boolean } {
  const nextImg = incoming?.question_image_drive_id || existing.question_image_drive_id || null;
  const nextDisplay = incoming?.display_name ?? existing.display_name ?? null;
  const metaChanged =
    nextImg !== (existing.question_image_drive_id || null) ||
    nextDisplay !== (existing.display_name ?? null) ||
    existing.unit_code !== ctx.unitCode;

  return {
    item: {
      ...existing,
      unit_id: ctx.unitId,
      unit_code: ctx.unitCode,
      order_index: ctx.orderIndex,
      question_image_drive_id: nextImg,
      display_name: nextDisplay,
    },
    metaChanged,
  };
}
