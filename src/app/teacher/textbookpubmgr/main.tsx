'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  BookMarked,
  BookOpen,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Edit3,
  Eye,
  GitBranch,
  GraduationCap,
  Layers,
  Loader2,
  MinusSquare,
  Plus,
  RefreshCw,
  Save,
  Scissors,
  Search,
  Sparkles,
  Square,
  Trash2,
  Users,
  Wand2,
} from 'lucide-react';
import { Textbook, TextbookItem, TextbookUnit } from '@/lib/textbookTypes';
import {
  PublishedTextbook,
  PublishedTextbookItem,
  PublishedTextbookMode,
  PublishedTextbookSourceRef,
  SimpleStudentOption,
  TextbookAssignment,
} from '@/lib/textbookPublishTypes';
import {
  collectDescendantUnitIds,
  deleteUnitInTree,
  getItemResolvedUnitId,
  getUnitShortDepthLabel,
  moveUnitInTree,
  normalizeTextbookUnits,
  recomputeUnitCodes,
  renameUnitInTree,
} from '@/lib/textbookTreeUtils';
import {
  bankSubtreeToIncoming,
  computeAdditiveTreeUpsert,
  findPublishedBooksUsingSourceBook,
  normalizeBookTitleKey,
  refreshPublishedItemMeta,
} from '@/lib/textbookDiffUtils';
import { setCachedTextbooks } from '@/lib/teacherAnalyticsCache';

interface PublishedSyncSummary {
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

const GRADES = ['전체', '중1', '중2', '중3', '고1', '고2', '고3'];

function getDepthBadgeStyle(depth: number): string {
  if (depth <= 1) return 'bg-slate-200 text-slate-700';
  if (depth === 2) return 'bg-indigo-100 text-indigo-700';
  if (depth === 3) return 'bg-purple-100 text-purple-700';
  return 'bg-emerald-100 text-emerald-700';
}

function getGradeBadgeColor(grade: string): string {
  if (grade.startsWith('중1')) return 'bg-pink-100 text-pink-700 border-pink-200';
  if (grade.startsWith('중2')) return 'bg-purple-100 text-purple-700 border-purple-200';
  if (grade.startsWith('중3')) return 'bg-blue-100 text-blue-700 border-blue-200';
  if (grade.startsWith('고1')) return 'bg-indigo-100 text-indigo-700 border-indigo-200';
  if (grade.startsWith('고2')) return 'bg-teal-100 text-teal-700 border-teal-200';
  if (grade.startsWith('고3')) return 'bg-amber-100 text-amber-800 border-amber-200';
  return 'bg-slate-100 text-slate-700 border-slate-200';
}

function getPublishModeBadge(mode: PublishedTextbookMode) {
  if (mode === 'full') {
    return {
      label: '⚡ DB 통째로',
      cls: 'bg-emerald-100 text-emerald-700 border-emerald-200',
    };
  }
  if (mode === 'mixed') {
    return {
      label: '🧩 복수 교재 믹스',
      cls: 'bg-purple-100 text-purple-700 border-purple-200',
    };
  }
  return {
    label: '✂️ 단원·문항 선별',
    cls: 'bg-indigo-100 text-indigo-700 border-indigo-200',
  };
}

export default function TextbookPublishManagerMain({
  canEdit = true,
  onOpenStudentAnalytics,
}: {
  canEdit?: boolean;
  onOpenStudentAnalytics?: (studentId: string, bookId?: string) => void;
} = {}) {
  // ── 1. 원천 교재 DB(즐겨찾기 풀) ──
  const [bankBooks, setBankBooks] = useState<Textbook[]>([]);
  const [bankItems, setBankItems] = useState<TextbookItem[]>([]);
  const [loadingBank, setLoadingBank] = useState<boolean>(true);
  const [bankGradeFilter, setBankGradeFilter] = useState<string>('전체');
  const [selectedBankBookId, setSelectedBankBookId] = useState<string | null>(null);

  // 좌측 즐겨찾기 DB 선별 상태
  const [expandedBankUnits, setExpandedBankUnits] = useState<Set<string>>(new Set());
  const [expandedBankItems, setExpandedBankItems] = useState<Set<string>>(new Set());
  const [checkedBankUnitIds, setCheckedBankUnitIds] = useState<Set<string>>(new Set());
  const [excludedBankItemIds, setExcludedBankItemIds] = useState<Set<string>>(new Set());

  // ── 2. 생성된 실전 교재 & 학생 배정 ──
  const [publishedBooks, setPublishedBooks] = useState<PublishedTextbook[]>([]);
  const [assignments, setAssignments] = useState<TextbookAssignment[]>([]);
  const [students, setStudents] = useState<SimpleStudentOption[]>([]);
  const [loadingPublish, setLoadingPublish] = useState<boolean>(true);

  // 현재 편집/선택 중인 실전 교재 (editingId === null 이면 새 교재 초안)
  const [editingPublishedId, setEditingPublishedId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState<string>('');
  const [draftDesc, setDraftDesc] = useState<string>('');
  const [draftGradeTag, setDraftGradeTag] = useState<string>('공통');
  const [draftMode, setDraftMode] = useState<PublishedTextbookMode>('selective');
  const [draftSourceBooks, setDraftSourceBooks] = useState<PublishedTextbookSourceRef[]>([]);
  const [draftUnits, setDraftUnits] = useState<TextbookUnit[]>([]);
  const [draftItems, setDraftItems] = useState<PublishedTextbookItem[]>([]);
  const [expandedDraftItems, setExpandedDraftItems] = useState<Set<string>>(new Set());
  const [collapsedDraftUnits, setCollapsedDraftUnits] = useState<Set<string>>(new Set());

  // 단원 이름 수정 모달 & 증분 업서트 검증 상태
  const [renameUnitModal, setRenameUnitModal] = useState<{ id: string; name: string } | null>(null);
  const [targetSyncBookId, setTargetSyncBookId] = useState<string | null>(null);
  const [syncPreview, setSyncPreview] = useState<PublishedSyncSummary | null>(null);
  const [syncPreviewLoading, setSyncPreviewLoading] = useState<boolean>(false);
  const [draftMergeNotice, setDraftMergeNotice] = useState<string | null>(null);

  // ── 3. 학년 무관 학생 배정 패널 상태 ──
  const [assignTargetBookId, setAssignTargetBookId] = useState<string | null>(null);
  const [assignGradeFilter, setAssignGradeFilter] = useState<string>('전체');
  const [assignSearchKeyword, setAssignSearchKeyword] = useState<string>('');
  const [checkedStudentIds, setCheckedStudentIds] = useState<Set<string>>(new Set());
  const [savingBook, setSavingBook] = useState<boolean>(false);
  const [savingAssign, setSavingAssign] = useState<boolean>(false);

  // 문항 미리보기
  const [previewFileId, setPreviewFileId] = useState<string | null>(null);
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState<boolean>(false);

  // ── 초기 로드 ──
  const fetchAllData = async (preferredPublishedId?: string | null) => {
    setLoadingBank(true);
    setLoadingPublish(true);
    try {
      const [bankRes, pubRes] = await Promise.all([
        fetch('/api/textbook/bank?grade=ALL'),
        fetch('/api/textbook/publish'),
      ]);
      const [bankData, pubData] = await Promise.all([bankRes.json(), pubRes.json()]);

      if (bankData?.success) {
        const books: Textbook[] = bankData.textbooks || [];
        setBankBooks(books);
        setBankItems(bankData.items || []);
        if (books.length > 0 && !selectedBankBookId) {
          setSelectedBankBookId(books[0].id);
        }
      }

      if (pubData?.success) {
        const pubs: PublishedTextbook[] = pubData.publishedTextbooks || [];
        const assigns: TextbookAssignment[] = pubData.assignments || [];
        setPublishedBooks(pubs);
        setAssignments(assigns);
        setStudents(pubData.students || []);

        const nextTargetId =
          preferredPublishedId !== undefined
            ? preferredPublishedId
            : assignTargetBookId && pubs.some((p) => p.id === assignTargetBookId)
            ? assignTargetBookId
            : pubs[0]?.id || null;

        setAssignTargetBookId(nextTargetId);
        if (nextTargetId) {
          const matchedBook = pubs.find((p) => p.id === nextTargetId);
          if (matchedBook && editingPublishedId === nextTargetId) {
            loadBookIntoEditor(matchedBook);
          }
          const assignedStuIds = new Set(
            assigns.filter((a) => a.published_textbook_id === nextTargetId).map((a) => a.student_id)
          );
          setCheckedStudentIds(assignedStuIds);
        }
      }
    } catch (e) {
      console.error('Failed to load textbook publish workspace:', e);
    } finally {
      setLoadingBank(false);
      setLoadingPublish(false);
    }
  };

  useEffect(() => {
    fetchAllData();
  }, []);

  // 배정 대상 교재가 바뀌면 해당 교재에 이미 배정된 학생들 체크 동기화
  useEffect(() => {
    if (!assignTargetBookId) {
      setCheckedStudentIds(new Set());
      return;
    }
    const ids = new Set(
      assignments
        .filter((a) => a.published_textbook_id === assignTargetBookId)
        .map((a) => a.student_id)
    );
    setCheckedStudentIds(ids);
  }, [assignTargetBookId, assignments]);

  // 학년 필터링된 교재 DB 목록
  const filteredBankBooks = useMemo(() => {
    if (bankGradeFilter === '전체') return bankBooks;
    return bankBooks.filter((b) => b.grade === bankGradeFilter);
  }, [bankBooks, bankGradeFilter]);

  const activeBankBook = useMemo(() => {
    return (
      filteredBankBooks.find((b) => b.id === selectedBankBookId) ||
      filteredBankBooks[0] ||
      null
    );
  }, [filteredBankBooks, selectedBankBookId]);

  const activeBankUnits = useMemo(() => {
    if (!activeBankBook) return [];
    return normalizeTextbookUnits(activeBankBook);
  }, [activeBankBook]);

  const activeBankItems = useMemo(() => {
    if (!activeBankBook) return [];
    return bankItems.filter((i) => i.textbook_id === activeBankBook.id);
  }, [bankItems, activeBankBook]);

  // 좌측 DB 전환 시 기본으로 모든 단원 펼치고 선택 초기화
  useEffect(() => {
    if (!activeBankBook) return;
    const units = normalizeTextbookUnits(activeBankBook);
    const firstExpand = new Set<string>();
    units.forEach((u) => firstExpand.add(u.id));
    setExpandedBankUnits(firstExpand);
    setCheckedBankUnitIds(new Set());
    setExcludedBankItemIds(new Set());
  }, [activeBankBook?.id]);

  // 좌측 교재 DB와 매칭되는 기존 실전 교재 탐색 (source_books 우선, 제목 fallback)
  const matchingPublishedBooks = useMemo(() => {
    if (!activeBankBook) return [];
    const bySource = findPublishedBooksUsingSourceBook(publishedBooks, activeBankBook.id);
    const seen = new Set(bySource.map((b) => b.id));
    const bankKey = normalizeBookTitleKey(activeBankBook.name);
    const byTitle = publishedBooks.filter(
      (pb) => !seen.has(pb.id) && bankKey && normalizeBookTitleKey(pb.title) === bankKey
    );
    return [...bySource, ...byTitle];
  }, [activeBankBook, publishedBooks]);

  // 선택 가능한 업서트 타깃 실전 교재 (매칭된 교재 우선, 편집 중인 교재 반영)
  const resolvedSyncTargetBookId = useMemo(() => {
    if (matchingPublishedBooks.length === 0) return null;
    if (targetSyncBookId && matchingPublishedBooks.some((b) => b.id === targetSyncBookId)) {
      return targetSyncBookId;
    }
    if (editingPublishedId && matchingPublishedBooks.some((b) => b.id === editingPublishedId)) {
      return editingPublishedId;
    }
    return matchingPublishedBooks[0].id;
  }, [matchingPublishedBooks, targetSyncBookId, editingPublishedId]);

  const fetchSyncPreview = async (pubId: string, sourceBookId: string) => {
    if (!canEdit) return;
    setSyncPreviewLoading(true);
    try {
      const res = await fetch('/api/textbook/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'preview_sync_upsert_published_textbook',
          id: pubId,
          sourceBookId,
        }),
      });
      const data = await res.json();
      if (data?.success && data.summary) {
        setSyncPreview(data.summary);
      } else {
        setSyncPreview(null);
      }
    } catch (e) {
      console.error('Failed to preview sync upsert:', e);
      setSyncPreview(null);
    } finally {
      setSyncPreviewLoading(false);
    }
  };

  const activeBankBookId = activeBankBook?.id || null;

  useEffect(() => {
    if (!canEdit || !activeBankBookId || !resolvedSyncTargetBookId) {
      setSyncPreview(null);
      return;
    }
    let cancelled = false;
    (async () => {
      setSyncPreviewLoading(true);
      try {
        const res = await fetch('/api/textbook/publish', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'preview_sync_upsert_published_textbook',
            id: resolvedSyncTargetBookId,
            sourceBookId: activeBankBookId,
          }),
        });
        const data = await res.json();
        if (!cancelled) {
          setSyncPreview(data?.success && data.summary ? data.summary : null);
        }
      } catch {
        if (!cancelled) setSyncPreview(null);
      } finally {
        if (!cancelled) setSyncPreviewLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [canEdit, activeBankBookId, resolvedSyncTargetBookId, publishedBooks]);

  // ── 좌측 DB 선별 유틸 ──
  function getUnitCheckState(unit: TextbookUnit): 'checked' | 'partial' | 'unchecked' {
    const descUnitIds = collectDescendantUnitIds(unit);
    const checkedCount = descUnitIds.filter((id) => checkedBankUnitIds.has(id)).length;
    if (checkedCount === 0) return 'unchecked';
    if (checkedCount < descUnitIds.length) return 'partial';

    const descSet = new Set(descUnitIds);
    const hasExcludedItem = activeBankItems.some(
      (i) => descSet.has(getItemResolvedUnitId(i)) && excludedBankItemIds.has(i.id)
    );
    return hasExcludedItem ? 'partial' : 'checked';
  }

  function toggleBankUnitCascade(unit: TextbookUnit) {
    const state = getUnitCheckState(unit);
    const descUnitIds = collectDescendantUnitIds(unit);
    const descSet = new Set(descUnitIds);
    const descItemIds = activeBankItems
      .filter((i) => descSet.has(getItemResolvedUnitId(i)))
      .map((i) => i.id);

    if (state === 'checked') {
      setCheckedBankUnitIds((prev) => {
        const next = new Set(prev);
        descUnitIds.forEach((id) => next.delete(id));
        return next;
      });
    } else {
      setCheckedBankUnitIds((prev) => {
        const next = new Set(prev);
        descUnitIds.forEach((id) => next.add(id));
        return next;
      });
      setExcludedBankItemIds((prev) => {
        const next = new Set(prev);
        descItemIds.forEach((id) => next.delete(id));
        return next;
      });
    }
  }

  function toggleBankItemExclude(item: TextbookItem, unit: TextbookUnit) {
    const unitId = getItemResolvedUnitId(item);
    if (!checkedBankUnitIds.has(unitId)) {
      // 해당 단원을 켜고, 같은 단원의 다른 문항은 제외 처리해 이 문항만 선택
      const siblingIds = activeBankItems
        .filter((i) => getItemResolvedUnitId(i) === unitId && i.id !== item.id)
        .map((i) => i.id);
      setCheckedBankUnitIds((prev) => {
        const next = new Set(prev);
        next.add(unitId);
        return next;
      });
      setExcludedBankItemIds((prev) => {
        const next = new Set(prev);
        siblingIds.forEach((id) => next.add(id));
        next.delete(item.id);
        return next;
      });
      return;
    }

    setExcludedBankItemIds((prev) => {
      const next = new Set(prev);
      if (next.has(item.id)) next.delete(item.id);
      else next.add(item.id);
      return next;
    });
  }

  // 좌측에서 선택된 단원/문항 수 계산
  const selectedBankSummary = useMemo(() => {
    if (!activeBankBook) return { unitCount: 0, itemCount: 0 };
    let unitCount = 0;
    let itemCount = 0;

    function countChecked(units: TextbookUnit[]) {
      for (const u of units) {
        const state = getUnitCheckState(u);
        if (state !== 'unchecked') {
          unitCount += 1;
          const direct = activeBankItems.filter(
            (i) => getItemResolvedUnitId(i) === u.id && !excludedBankItemIds.has(i.id)
          );
          itemCount += direct.length;
          if (u.children?.length) countChecked(u.children);
        }
      }
    }
    countChecked(activeBankUnits);
    return { unitCount, itemCount };
  }, [activeBankBook, activeBankUnits, activeBankItems, checkedBankUnitIds, excludedBankItemIds]);

  // ── 좌측 → 중앙(실전 교재 초안/편집기)로 단원·문항 추가(또는 통째로 등록) ──
  function cloneSelectedSubtreeFromBank(
    sourceBook: Textbook,
    units: TextbookUnit[],
    items: TextbookItem[],
    includeAll: boolean
  ): { clonedUnits: TextbookUnit[]; clonedItems: PublishedTextbookItem[] } {
    const clonedItems: PublishedTextbookItem[] = [];

    function walk(nodes: TextbookUnit[]): TextbookUnit[] {
      const result: TextbookUnit[] = [];
      for (const u of nodes) {
        const isIncluded = includeAll || getUnitCheckState(u) !== 'unchecked';
        if (!isIncluded) continue;

        const newUnitId = `tmp_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
        const directItems = items
          .filter(
            (i) =>
              getItemResolvedUnitId(i) === u.id &&
              (includeAll || !excludedBankItemIds.has(i.id))
          )
          .sort((a, b) => (a.order_index || 0) - (b.order_index || 0));

        directItems.forEach((raw, idx) => {
          clonedItems.push({
            id: `tmpi_${Date.now()}_${clonedItems.length}_${Math.random().toString(36).substring(2, 6)}`,
            published_textbook_id: editingPublishedId || 'draft',
            unit_id: newUnitId,
            unit_code: u.code,
            drive_id: raw.drive_id,
            name: raw.name,
            display_name: raw.display_name || null,
            question_number: raw.question_number ?? null,
            question_image_drive_id: raw.question_image_drive_id || null,
            folder_name: raw.folder_name || null,
            folder_path: raw.folder_path || null,
            source_book_id: sourceBook.id,
            source_book_name: sourceBook.name,
            source_unit_name: u.name,
            order_index: idx + 1,
          });
        });

        result.push({
          id: newUnitId,
          textbook_id: editingPublishedId || 'draft',
          parent_id: null,
          name: u.name,
          depth: u.depth,
          code: u.code,
          order_index: result.length + 1,
          children: u.children?.length ? walk(u.children) : [],
        });
      }
      return result;
    }

    const clonedUnits = walk(units);
    return { clonedUnits, clonedItems };
  }

  // ⚡ 이 DB 통째로 바로 실전 교재로 등록
  const handleQuickPublishFullBook = async () => {
    if (!canEdit || !activeBankBook) return;
    const { clonedUnits, clonedItems } = cloneSelectedSubtreeFromBank(
      activeBankBook,
      activeBankUnits,
      activeBankItems,
      true
    );
    if (clonedUnits.length === 0) {
      alert('선택한 교재 DB에 등록된 단원이 없습니다.');
      return;
    }

    const defaultTitle = activeBankBook.name;
    const customTitle = prompt(
      `[${activeBankBook.name}] DB를 통째로 실전 교재로 등록합니다.\n등록할 교재명을 확인하세요:`,
      defaultTitle
    );
    if (!customTitle || !customTitle.trim()) return;

    setSavingBook(true);
    try {
      const res = await fetch('/api/textbook/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_published_textbook',
          title: customTitle.trim(),
          description: `${activeBankBook.name} DB 전체 수록 (${clonedItems.length}문항)`,
          grade_tag: activeBankBook.grade,
          publish_mode: 'full',
          source_books: [
            { id: activeBankBook.id, name: activeBankBook.name, grade: activeBankBook.grade },
          ],
          units: clonedUnits,
          items: clonedItems,
        }),
      });
      const data = await res.json();
      if (data.success && data.textbook) {
        await setCachedTextbooks([data.textbook]);
        alert(`✅ '${data.textbook.title}' 교재가 통째로 등록되었습니다! 우측 패널에서 학년 상관없이 학생에게 배정할 수 있습니다.`);
        await fetchAllData(data.textbook.id);
        loadBookIntoEditor(data.textbook);
      } else {
        alert(data.error || '교재 등록 실패');
      }
    } catch (e) {
      console.error(e);
      alert('네트워크 오류가 발생했습니다.');
    } finally {
      setSavingBook(false);
    }
  };

  // 🔄 기존 실전 교재와 원본 DB 자동 비교 후 추가분만 업서트
  const handleSyncUpsertPublishedBook = async (useCheckedSelectionOnly: boolean = false) => {
    if (!canEdit || !activeBankBook || !resolvedSyncTargetBookId) return;
    const targetPub = publishedBooks.find((p) => p.id === resolvedSyncTargetBookId);
    if (!targetPub) return;

    const incomingUnitsPayload = useCheckedSelectionOnly
      ? bankSubtreeToIncoming(activeBankBook, activeBankUnits, activeBankItems, {
          isUnitIncluded: (u) => getUnitCheckState(u) !== 'unchecked',
          isItemIncluded: (item) => !excludedBankItemIds.has(item.id),
        })
      : undefined;

    if (useCheckedSelectionOnly && (!incomingUnitsPayload || incomingUnitsPayload.length === 0)) {
      alert('좌측에서 업서트할 단원이나 문항을 먼저 체크해주세요.');
      return;
    }

    setSavingBook(true);
    try {
      // 실행 직전 서버 최신 검증
      const preRes = await fetch('/api/textbook/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'preview_sync_upsert_published_textbook',
          id: resolvedSyncTargetBookId,
          sourceBookId: activeBankBook.id,
          incomingUnits: incomingUnitsPayload,
          source_books: [
            { id: activeBankBook.id, name: activeBankBook.name, grade: activeBankBook.grade },
          ],
        }),
      });
      const preData = await preRes.json();
      if (!preData?.success || !preData.summary) {
        alert(preData?.error || '사전 비교 검증에 실패했습니다.');
        return;
      }

      const s: PublishedSyncSummary = preData.summary;
      setSyncPreview(s);

      if (s.addedUnitsCount === 0 && s.addedItemCount === 0 && s.updatedMetaCount === 0) {
        alert(`'${s.publishedTitle}' 교재는 이미 최신 상태입니다. (추가할 신규 단원/문항 없음)`);
        return;
      }

      const confirmLines = [
        `[${s.publishedTitle}] 실전 교재에 추가분만 업서트합니다.`,
        `• 신규 단원: +${s.addedUnitsCount}개 (기존 유지 ${s.matchedUnitsCount}개)`,
        `• 신규 문항: +${s.addedItemCount}문항 (기존 중복 ${s.skippedExistingCount}문항 제외 → 총 ${s.totalAfterItemCount}문항)`,
        `• 배정 학생: ${s.assignedStudentCount}명 (기존 배정 및 풀이 기록 그대로 유지)`,
      ];
      if (s.missingChoiceBankCount > 0) {
        confirmLines.push(
          `⚠️ 신규 문항 중 객관식 보기 뱅크 미등록 ${s.missingChoiceBankCount}문항 포함 (추후 객관식화 가능)`
        );
      }
      if (!confirm(confirmLines.join('\n'))) return;

      const execRes = await fetch('/api/textbook/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'sync_upsert_published_textbook',
          id: resolvedSyncTargetBookId,
          sourceBookId: activeBankBook.id,
          incomingUnits: incomingUnitsPayload,
          source_books: [
            { id: activeBankBook.id, name: activeBankBook.name, grade: activeBankBook.grade },
          ],
        }),
      });
      const execData = await execRes.json();
      if (execData?.success && execData.textbook) {
        await setCachedTextbooks([execData.textbook]);
        const resSum: PublishedSyncSummary = execData.summary;
        alert(
          `✅ '${execData.textbook.title}' 업서트 완료!\n` +
            `• +${resSum.addedUnitsCount}단원 · +${resSum.addedItemCount}문항 추가 (총 ${resSum.totalAfterItemCount}문항)`
        );
        setCheckedBankUnitIds(new Set());
        setExcludedBankItemIds(new Set());
        await fetchAllData(execData.textbook.id);
        loadBookIntoEditor(execData.textbook);
      } else {
        alert(execData?.error || '실전 교재 업서트에 실패했습니다.');
      }
    } catch (e) {
      console.error(e);
      alert('네트워크 오류가 발생했습니다.');
    } finally {
      setSavingBook(false);
    }
  };

  // ➕ 선택한 단원·문항을 중앙 편집기(새 교재 초안 또는 편집 중인 교재)에 중복 없이 비교 병합(업서트) / 믹스
  const handleAddSelectedToDraft = () => {
    if (!activeBankBook || selectedBankSummary.unitCount === 0) {
      alert('좌측에서 담을 단원이나 문항을 먼저 체크해주세요.');
      return;
    }

    const mergedSources = [...draftSourceBooks];
    if (!mergedSources.some((s) => s.id === activeBankBook.id)) {
      mergedSources.push({
        id: activeBankBook.id,
        name: activeBankBook.name,
        grade: activeBankBook.grade,
      });
    }

    // 중앙 편집기에 이미 단원이 있으면 중복 단원/문항 없이 자동 비교 병합(Additive Upsert)
    if (draftUnits.length > 0) {
      const incomingUnits = bankSubtreeToIncoming(activeBankBook, activeBankUnits, activeBankItems, {
        isUnitIncluded: (u) => getUnitCheckState(u) !== 'unchecked',
        isItemIncluded: (item) => !excludedBankItemIds.has(item.id),
      });
      if (incomingUnits.length === 0) return;

      const mergeResult = computeAdditiveTreeUpsert<PublishedTextbookItem>({
        textbookId: editingPublishedId || 'draft',
        existingUnits: draftUnits,
        existingItems: draftItems,
        incomingUnits,
        getItemUnitId: (item) => item.unit_id,
        makeUnitId: (depth) =>
          `tmp_${Date.now()}_${depth}_${Math.random().toString(36).substring(2, 7)}`,
        buildNewItem: (raw, ctx) => ({
          id: `tmpi_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
          published_textbook_id: editingPublishedId || 'draft',
          unit_id: ctx.unitId,
          unit_code: ctx.unitCode,
          drive_id: raw.drive_id,
          name: raw.name,
          display_name: raw.display_name || null,
          question_number: raw.question_number ?? null,
          question_image_drive_id: raw.question_image_drive_id || null,
          folder_name: raw.folder_name || null,
          folder_path: raw.folder_path || null,
          source_book_id: raw.source_book_id || activeBankBook.id,
          source_book_name: raw.source_book_name || activeBankBook.name,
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

      setDraftUnits(mergeResult.mergedUnits);
      setDraftItems(mergeResult.mergedItems);
      setDraftSourceBooks(mergedSources);
      if (mergedSources.length > 1) {
        setDraftMode('mixed');
        setDraftGradeTag('믹스');
      }
      setDraftMergeNotice(
        `자동 비교 병합 완료: +${mergeResult.addedUnitsCount}단원 · +${mergeResult.addedItems.length}문항 추가 (중복 ${mergeResult.skippedExistingCount}문항 제외)`
      );
      setCheckedBankUnitIds(new Set());
      setExcludedBankItemIds(new Set());
      return;
    }

    const { clonedUnits, clonedItems } = cloneSelectedSubtreeFromBank(
      activeBankBook,
      activeBankUnits,
      activeBankItems,
      false
    );

    if (clonedUnits.length === 0) return;

    const nextUnits = recomputeUnitCodes([...draftUnits, ...clonedUnits]);
    const nextItems = [...draftItems, ...clonedItems];

    setDraftUnits(nextUnits);
    setDraftItems(nextItems);
    setDraftSourceBooks(mergedSources);
    setDraftMergeNotice(null);

    // 모드 자동 판별 (복수 DB가 섞였으면 mixed, 아니면 selective)
    if (mergedSources.length > 1) {
      setDraftMode('mixed');
      setDraftGradeTag('믹스');
      if (!draftTitle.trim()) {
        setDraftTitle(`${mergedSources.map((s) => s.name).join(' + ')} 믹스교재`);
      }
    } else {
      setDraftMode('selective');
      setDraftGradeTag(activeBankBook.grade);
      if (!draftTitle.trim()) {
        setDraftTitle(`${activeBankBook.name} (선별)`);
      }
    }

    // 좌측 체크 초기화해서 바로 다른 DB로 넘어가 믹스할 수 있게 함
    setCheckedBankUnitIds(new Set());
    setExcludedBankItemIds(new Set());
  };

  async function loadBookIntoEditor(book: PublishedTextbook) {
    setDraftMergeNotice(null);
    setEditingPublishedId(book.id);
    setDraftTitle(book.title);
    setDraftDesc(book.description || '');
    setDraftGradeTag(book.grade_tag || '공통');
    setDraftMode(book.publish_mode);
    setDraftSourceBooks(book.source_books || []);
    setDraftUnits(book.units || []);
    setDraftItems(book.items || []);
    setAssignTargetBookId(book.id);

    if ((!book.items || book.items.length === 0) && (book.item_count || 0) > 0) {
      try {
        const res = await fetch(`/api/textbook/publish?bookId=${encodeURIComponent(book.id)}`);
        const data = await res.json();
        if (data?.success && data.textbook) {
          setDraftUnits(data.textbook.units || []);
          setDraftItems(data.textbook.items || []);
          setPublishedBooks((prev) =>
            prev.map((p) => (p.id === book.id ? data.textbook : p))
          );
        }
      } catch (e) {
        console.error('Failed to lazy-load book items:', e);
      }
    }
  }

  function startNewDraftBook() {
    setDraftMergeNotice(null);
    setEditingPublishedId(null);
    setDraftTitle('');
    setDraftDesc('');
    setDraftGradeTag('공통');
    setDraftMode('selective');
    setDraftSourceBooks([]);
    setDraftUnits([]);
    setDraftItems([]);
  }

  // ── 중앙 편집기 저장(신규 발행 or 수정 저장) ──
  const handleSaveDraftBook = async () => {
    if (!canEdit) return;
    if (!draftTitle.trim()) {
      alert('생성할 교재명을 입력해주세요.');
      return;
    }
    if (draftUnits.length === 0) {
      alert('좌측 교재 DB에서 단원이나 문항을 1개 이상 담아주세요.');
      return;
    }

    setSavingBook(true);
    try {
      const action = editingPublishedId ? 'update_published_textbook' : 'create_published_textbook';
      const payload: any = {
        action,
        title: draftTitle.trim(),
        description: draftDesc.trim(),
        grade_tag: draftGradeTag,
        publish_mode: draftSourceBooks.length > 1 ? 'mixed' : draftMode,
        source_books: draftSourceBooks,
        units: draftUnits,
        items: draftItems,
      };
      if (editingPublishedId) payload.id = editingPublishedId;

      const res = await fetch('/api/textbook/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (data.success && data.textbook) {
        await setCachedTextbooks([data.textbook]);
        alert(
          editingPublishedId
            ? `✅ '${data.textbook.title}' 교재 구성이 저장되었습니다.`
            : `✅ '${data.textbook.title}' 실전 교재가 생성되었습니다! 이제 우측에서 학생에게 배정할 수 있습니다.`
        );
        await fetchAllData(data.textbook.id);
        loadBookIntoEditor(data.textbook);
      } else {
        alert(data.error || '교재 저장에 실패했습니다.');
      }
    } catch (e) {
      console.error(e);
      alert('네트워크 오류가 발생했습니다.');
    } finally {
      setSavingBook(false);
    }
  };

  const handleDeletePublishedBook = async (book: PublishedTextbook) => {
    if (!canEdit) return;
    if (!confirm(`'${book.title}' 교재를 삭제하시겠습니까?\n배정된 학생 목록에서도 함께 제거됩니다.`)) return;

    try {
      const res = await fetch('/api/textbook/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete_published_textbook', id: book.id }),
      });
      const data = await res.json();
      if (data.success) {
        if (editingPublishedId === book.id) startNewDraftBook();
        await fetchAllData(null);
      }
    } catch (e) {
      console.error(e);
    }
  };

  // ── 중앙 편집기 내 단원/문항 편집 핸들러 ──
  const handleRemoveDraftUnit = (unit: TextbookUnit) => {
    const removedIds = new Set(collectDescendantUnitIds(unit));
    setDraftUnits((prev) => deleteUnitInTree(prev, unit.id));
    setDraftItems((prev) => prev.filter((item) => !removedIds.has(item.unit_id)));
  };

  const handleMoveDraftUnit = (unitId: string, dir: 'up' | 'down') => {
    setDraftUnits((prev) => moveUnitInTree(prev, unitId, dir));
  };

  const handleRemoveDraftItem = (itemId: string) => {
    setDraftItems((prev) => prev.filter((i) => i.id !== itemId));
  };

  const handleMoveDraftItem = (unitId: string, itemId: string, dir: 'up' | 'down') => {
    setDraftItems((prev) => {
      const unitItems = prev.filter((i) => i.unit_id === unitId);
      const others = prev.filter((i) => i.unit_id !== unitId);
      const idx = unitItems.findIndex((i) => i.id === itemId);
      if (idx === -1) return prev;
      const targetIdx = dir === 'up' ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= unitItems.length) return prev;
      const tmp = unitItems[idx];
      unitItems[idx] = unitItems[targetIdx];
      unitItems[targetIdx] = tmp;
      const reindexed = unitItems.map((it, i) => ({ ...it, order_index: i + 1 }));
      return [...others, ...reindexed];
    });
  };

  // ── 우측: 학년 무관 학생 배정 필터 & 저장 ──
  const filteredStudents = useMemo(() => {
    const kw = assignSearchKeyword.trim().toLowerCase();
    return students.filter((s) => {
      if (assignGradeFilter !== '전체' && !s.grade.startsWith(assignGradeFilter)) {
        return false;
      }
      if (kw && !s.name.toLowerCase().includes(kw) && !s.grade.toLowerCase().includes(kw)) {
        return false;
      }
      return true;
    });
  }, [students, assignGradeFilter, assignSearchKeyword]);

  const activeAssignBook = useMemo(() => {
    return publishedBooks.find((b) => b.id === assignTargetBookId) || null;
  }, [publishedBooks, assignTargetBookId]);

  const handleToggleStudentAssign = (studentId: string) => {
    setCheckedStudentIds((prev) => {
      const next = new Set(prev);
      if (next.has(studentId)) next.delete(studentId);
      else next.add(studentId);
      return next;
    });
  };

  const handleSaveAssignments = async () => {
    if (!canEdit || !activeAssignBook) return;
    setSavingAssign(true);
    try {
      const selectedStudents = students.filter((s) => checkedStudentIds.has(s.id));
      const res = await fetch('/api/textbook/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'sync_assignments',
          publishedTextbookId: activeAssignBook.id,
          students: selectedStudents,
        }),
      });
      const data = await res.json();
      if (data.success) {
        setAssignments(data.assignments || []);
        alert(
          `✅ '${activeAssignBook.title}' 교재가 선택한 ${data.assignedCount}명의 학생에게 배정되었습니다!`
        );
      } else {
        alert(data.error || '배정 저장 실패');
      }
    } catch (e) {
      console.error(e);
      alert('네트워크 오류가 발생했습니다.');
    } finally {
      setSavingAssign(false);
    }
  };

  // 문항 미리보기
  const handlePreviewFile = async (driveId: string) => {
    setPreviewFileId(driveId);
    setPreviewLoading(true);
    setPreviewHtml(null);
    try {
      const res = await fetch(`/api/drive/library/file?fileId=${encodeURIComponent(driveId)}&type=html`);
      const data = await res.json();
      if (data.success && data.data) setPreviewHtml(data.data);
    } catch (e) {
      console.error(e);
    } finally {
      setPreviewLoading(false);
    }
  };

  // ── 좌측 원천 DB 트리 렌더러 ──
  const renderBankTree = (units: TextbookUnit[]) => {
    return (
      <div className="space-y-1.5">
        {units.map((u) => {
          const isExpanded = expandedBankUnits.has(u.id);
          const state = getUnitCheckState(u);
          const directItems = activeBankItems
            .filter((i) => getItemResolvedUnitId(i) === u.id)
            .sort((a, b) => (a.order_index || 0) - (b.order_index || 0));
          const hasChildren = (u.children && u.children.length > 0) || directItems.length > 0;
          const isItemsShown = expandedBankItems.has(u.id);

          const selectedDirectCount = directItems.filter((i) => !excludedBankItemIds.has(i.id)).length;

          return (
            <div key={u.id} className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div
                className={`p-2 flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                  state !== 'unchecked' ? 'bg-indigo-50/70' : 'hover:bg-slate-50'
                }`}
                onClick={() => {
                  setExpandedBankUnits((prev) => {
                    const next = new Set(prev);
                    if (next.has(u.id)) next.delete(u.id);
                    else next.add(u.id);
                    return next;
                  });
                }}
              >
                <div className="flex items-center gap-1.5 min-w-0 flex-1">
                  {hasChildren ? (
                    <span className="w-4 h-4 flex items-center justify-center text-slate-400 shrink-0">
                      {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    </span>
                  ) : (
                    <span className="w-4 shrink-0" />
                  )}

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleBankUnitCascade(u);
                    }}
                    className="p-0.5 cursor-pointer shrink-0"
                  >
                    {state === 'checked' ? (
                      <CheckSquare size={15} className="text-indigo-600 fill-indigo-100" />
                    ) : state === 'partial' ? (
                      <MinusSquare size={15} className="text-indigo-500 fill-indigo-50" />
                    ) : (
                      <Square size={15} className="text-slate-400" />
                    )}
                  </button>

                  <span
                    className={`text-[10px] font-black px-1.5 py-0.5 rounded shrink-0 ${getDepthBadgeStyle(
                      u.depth
                    )}`}
                  >
                    {getUnitShortDepthLabel(u.depth)}·{u.code}
                  </span>
                  <span className="text-xs font-black text-slate-800 truncate">{u.name}</span>
                </div>

                <span className="text-[10px] font-bold text-slate-500 shrink-0">
                  {state === 'partial' && directItems.length > 0
                    ? `${selectedDirectCount}/${directItems.length}`
                    : `${u.totalItemCount ?? directItems.length}문항`}
                </span>
              </div>

              {isExpanded && (
                <div className="p-2 pt-1 space-y-1.5 border-t border-slate-100 bg-slate-50/40">
                  {directItems.length > 0 && (
                    <div>
                      <button
                        type="button"
                        onClick={() => {
                          setExpandedBankItems((prev) => {
                            const next = new Set(prev);
                            if (next.has(u.id)) next.delete(u.id);
                            else next.add(u.id);
                            return next;
                          });
                        }}
                        className="text-[11px] font-black text-indigo-600 hover:underline cursor-pointer mb-1"
                      >
                        {isItemsShown
                          ? `문항 접기 ▲`
                          : `개별 문항 선택/제외 (${directItems.length}문항) ▼`}
                      </button>

                      {isItemsShown && (
                        <div className="grid grid-cols-1 gap-1 mt-1">
                          {directItems.map((item) => {
                            const isItemSelected =
                              checkedBankUnitIds.has(u.id) && !excludedBankItemIds.has(item.id);
                            return (
                              <div
                                key={item.id}
                                onClick={() => toggleBankItemExclude(item, u)}
                                className={`flex items-center justify-between px-2 py-1 rounded-lg text-[11px] cursor-pointer border transition-colors ${
                                  isItemSelected
                                    ? 'bg-indigo-50 border-indigo-200 text-indigo-900 font-bold'
                                    : 'bg-white border-slate-200 text-slate-500 hover:bg-slate-50'
                                }`}
                              >
                                <div className="flex items-center gap-1.5 min-w-0">
                                  {isItemSelected ? (
                                    <CheckSquare size={12} className="text-indigo-600 shrink-0" />
                                  ) : (
                                    <Square size={12} className="text-slate-300 shrink-0" />
                                  )}
                                  <span className="truncate">{item.name}</span>
                                </div>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handlePreviewFile(item.drive_id);
                                  }}
                                  className="p-0.5 text-slate-400 hover:text-indigo-600 cursor-pointer"
                                  title="문제 미리보기"
                                >
                                  <Eye size={12} />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {u.children?.length > 0 && renderBankTree(u.children)}
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  // ── 중앙 편집기 트리 렌더러 ──
  const renderDraftUnitTree = (units: TextbookUnit[]) => {
    return (
      <div className="space-y-2">
        {units.map((u, idx) => {
          const isCollapsed = collapsedDraftUnits.has(u.id);
          const directItems = draftItems
            .filter((i) => i.unit_id === u.id)
            .sort((a, b) => (a.order_index || 0) - (b.order_index || 0));
          const isItemsOpen = expandedDraftItems.has(u.id);

          return (
            <div key={u.id} className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="px-2.5 py-2 bg-slate-50 border-b border-slate-100 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => {
                      setCollapsedDraftUnits((prev) => {
                        const next = new Set(prev);
                        if (next.has(u.id)) next.delete(u.id);
                        else next.add(u.id);
                        return next;
                      });
                    }}
                    className="w-4 h-4 flex items-center justify-center text-slate-400 cursor-pointer shrink-0"
                  >
                    {isCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                  </button>
                  <span
                    className={`text-[10px] font-black px-1.5 py-0.5 rounded shrink-0 ${getDepthBadgeStyle(
                      u.depth
                    )}`}
                  >
                    {getUnitShortDepthLabel(u.depth)}·{u.code}
                  </span>
                  <span className="text-xs font-black text-slate-800 truncate">{u.name}</span>
                </div>

                <div className="flex items-center gap-0.5 shrink-0">
                  {directItems.length > 0 && (
                    <span className="text-[10px] font-black text-indigo-600 bg-indigo-50 px-1.5 py-0.5 rounded mr-1">
                      {directItems.length}문항
                    </span>
                  )}
                  {canEdit && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleMoveDraftUnit(u.id, 'up')}
                        disabled={idx === 0}
                        className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-20 cursor-pointer"
                        title="위로"
                      >
                        <ArrowUp size={11} />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleMoveDraftUnit(u.id, 'down')}
                        disabled={idx === units.length - 1}
                        className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-20 cursor-pointer"
                        title="아래로"
                      >
                        <ArrowDown size={11} />
                      </button>
                      <button
                        type="button"
                        onClick={() => setRenameUnitModal({ id: u.id, name: u.name })}
                        className="p-1 text-slate-400 hover:text-indigo-600 cursor-pointer"
                        title="단원명 수정"
                      >
                        <Edit3 size={11} />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemoveDraftUnit(u)}
                        className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                        title="단원 빼기"
                      >
                        <Trash2 size={11} />
                      </button>
                    </>
                  )}
                </div>
              </div>

              {!isCollapsed && (
                <div className="p-2 space-y-2">
                  {directItems.length > 0 && (
                    <div>
                      <button
                        type="button"
                        onClick={() => {
                          setExpandedDraftItems((prev) => {
                            const next = new Set(prev);
                            if (next.has(u.id)) next.delete(u.id);
                            else next.add(u.id);
                            return next;
                          });
                        }}
                        className="text-[11px] font-black text-indigo-600 hover:underline cursor-pointer"
                      >
                        {isItemsOpen
                          ? '문항 목록 접기 ▲'
                          : `수록 문항 보기/빼기 (${directItems.length}개) ▼`}
                      </button>

                      {isItemsOpen && (
                        <div className="space-y-1 mt-1.5">
                          {directItems.map((q, qIdx) => (
                            <div
                              key={q.id}
                              className="flex items-center justify-between px-2 py-1.5 rounded-lg bg-slate-50 border border-slate-200/80 text-[11px]"
                            >
                              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                <span className="w-4 h-4 rounded bg-indigo-100 text-indigo-700 font-black text-[9px] flex items-center justify-center shrink-0">
                                  {qIdx + 1}
                                </span>
                                <span className="font-bold text-slate-800 truncate">{q.name}</span>
                                {q.source_book_name && (
                                  <span className="text-[9px] bg-purple-100 text-purple-700 px-1.5 py-0.5 rounded font-bold shrink-0">
                                    {q.source_book_name}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-0.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => handlePreviewFile(q.drive_id)}
                                  className="p-1 text-slate-400 hover:text-indigo-600 cursor-pointer"
                                  title="미리보기"
                                >
                                  <Eye size={11} />
                                </button>
                                {canEdit && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => handleMoveDraftItem(u.id, q.id, 'up')}
                                      disabled={qIdx === 0}
                                      className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-20 cursor-pointer"
                                    >
                                      <ArrowUp size={10} />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleMoveDraftItem(u.id, q.id, 'down')}
                                      disabled={qIdx === directItems.length - 1}
                                      className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-20 cursor-pointer"
                                    >
                                      <ArrowDown size={10} />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveDraftItem(q.id)}
                                      className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                                      title="문항 빼기"
                                    >
                                      <Trash2 size={11} />
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {u.children?.length > 0 && renderDraftUnitTree(u.children)}
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className="p-6 md:p-8 max-w-[1680px] mx-auto space-y-6 animate-in fade-in duration-300">
      {/* ── 상단 헤더 ── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <div className="flex items-center gap-3 mb-1 flex-wrap">
            <div className="w-10 h-10 bg-gradient-to-br from-indigo-600 to-purple-600 text-white rounded-xl flex items-center justify-center font-black shadow-lg shadow-indigo-200">
              <BookMarked size={22} />
            </div>
            <h1 className="text-2xl font-black text-slate-800 tracking-tight">교재 생성 및 배정</h1>
            <span className="text-xs px-2.5 py-1 bg-indigo-50 text-indigo-600 border border-indigo-200 rounded-full font-bold">
              DB 즐겨찾기 → 통째로 · 선별 · 믹스 발행 &amp; 학년 무관 배정
            </span>
          </div>
          <p className="text-xs md:text-sm font-medium text-slate-500">
            <strong>교재자료 DB</strong>를 즐겨찾기 풀처럼 활용하여 통째로 등록하거나 여러 교재의 단원·문항을 믹스해 실전 교재를 만들고, 학년 제한 없이 학생에게 배정합니다.
          </p>
        </div>

        {canEdit && (
          <button
            type="button"
            onClick={startNewDraftBook}
            className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-2xl text-xs font-black shadow-md shadow-indigo-200 flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
          >
            <Plus size={15} />
            <span>+ 새 실전 교재 만들기</span>
          </button>
        )}
      </div>

      {/* ── 메인 3단 워크스페이스 ── */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* ══ 1열(4): 교재 DB 즐겨찾기 풀 & 단원·문항 선별 ══ */}
        <div className="xl:col-span-4 bg-white rounded-3xl border border-slate-200 p-5 shadow-xs space-y-4 flex flex-col min-h-[700px]">
          <div className="border-b border-slate-100 pb-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-black text-slate-800 text-sm flex items-center gap-2">
                <Layers size={16} className="text-indigo-600" />
                <span>1. 교재 DB 즐겨찾기 풀</span>
              </h3>
              <span className="text-[10px] font-black bg-purple-50 text-purple-700 px-2 py-0.5 rounded-md border border-purple-200">
                다중 DB 믹스 가능
              </span>
            </div>

            {/* 학년 필터 칩 */}
            <div className="flex items-center gap-1 flex-wrap">
              {GRADES.map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setBankGradeFilter(g)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-black transition-colors cursor-pointer ${
                    bankGradeFilter === g
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {g}
                </button>
              ))}
            </div>

            {/* 교재 DB 선택 */}
            {loadingBank ? (
              <div className="py-4 text-center text-xs text-slate-400">
                <Loader2 size={18} className="animate-spin inline mr-1.5 text-indigo-600" />
                교재 DB 목록 불러오는 중...
              </div>
            ) : filteredBankBooks.length === 0 ? (
              <div className="p-4 rounded-xl bg-slate-50 border border-dashed border-slate-200 text-center text-xs text-slate-400">
                해당 학년에 구축된 교재 DB가 없습니다.
              </div>
            ) : (
              <div className="space-y-2">
                <select
                  value={activeBankBook?.id || ''}
                  onChange={(e) => setSelectedBankBookId(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-black text-slate-800 focus:outline-none focus:border-indigo-600 cursor-pointer"
                >
                  {filteredBankBooks.map((b) => (
                    <option key={b.id} value={b.id}>
                      [{b.grade}] {b.name} ({bankItems.filter((i) => i.textbook_id === b.id).length}문항)
                    </option>
                  ))}
                </select>

                {canEdit && activeBankBook && (
                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={handleQuickPublishFullBook}
                      disabled={savingBook}
                      className="w-full py-2 px-3 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded-xl text-xs font-black transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Wand2 size={14} />
                      <span>⚡ 이 교재 DB 통째로 바로 등록</span>
                    </button>

                    {/* 동일 교재 DB로 만든 기존 실전 교재 자동 감지 & 비교 업서트 카드 */}
                    {matchingPublishedBooks.length > 0 && (
                      <div className="p-3 rounded-2xl bg-gradient-to-br from-indigo-50/90 to-emerald-50/70 border border-indigo-200 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-black text-indigo-800 flex items-center gap-1">
                            <GitBranch size={13} className="text-emerald-600 shrink-0" />
                            <span>기존 실전 교재 자동 비교·업서트</span>
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              resolvedSyncTargetBookId &&
                              fetchSyncPreview(resolvedSyncTargetBookId, activeBankBook.id)
                            }
                            disabled={syncPreviewLoading}
                            className="p-1 text-indigo-600 hover:bg-white rounded-md cursor-pointer"
                            title="원본 DB 다시 검증"
                          >
                            <RefreshCw size={12} className={syncPreviewLoading ? 'animate-spin' : ''} />
                          </button>
                        </div>

                        {matchingPublishedBooks.length > 1 ? (
                          <select
                            value={resolvedSyncTargetBookId || ''}
                            onChange={(e) => setTargetSyncBookId(e.target.value)}
                            className="w-full px-2.5 py-1.5 bg-white border border-indigo-200 rounded-xl text-[11px] font-black text-slate-800 focus:outline-none cursor-pointer"
                          >
                            {matchingPublishedBooks.map((pb) => (
                              <option key={pb.id} value={pb.id}>
                                {pb.title} ({pb.item_count ?? pb.items.length}문항)
                              </option>
                            ))}
                          </select>
                        ) : (
                          <div className="text-[11px] font-black text-slate-800 truncate bg-white/80 px-2.5 py-1 rounded-lg border border-indigo-100">
                            대상: {matchingPublishedBooks[0].title}
                          </div>
                        )}

                        {syncPreviewLoading ? (
                          <div className="text-[11px] text-slate-500 font-bold flex items-center gap-1.5">
                            <Loader2 size={12} className="animate-spin text-indigo-600" />
                            <span>변경분 자동 검증 중...</span>
                          </div>
                        ) : syncPreview ? (
                          <div className="space-y-1 text-[11px]">
                            {syncPreview.addedUnitsCount > 0 || syncPreview.addedItemCount > 0 ? (
                              <div className="font-bold text-slate-700 leading-snug">
                                <span className="text-emerald-700 font-black">
                                  +{syncPreview.addedUnitsCount}단원 · +{syncPreview.addedItemCount}문항
                                </span>{' '}
                                추가 가능 (기존 {syncPreview.skippedExistingCount}문항 유지 · 배정{' '}
                                {syncPreview.assignedStudentCount}명 보존)
                              </div>
                            ) : (
                              <div className="font-bold text-slate-500 flex items-center gap-1">
                                <CheckCircle2 size={12} className="text-emerald-600 shrink-0" />
                                <span>이미 최신 상태 (미반영 문항 없음)</span>
                              </div>
                            )}

                            {syncPreview.missingChoiceBankCount > 0 && (
                              <div className="text-[10px] font-bold text-amber-700 flex items-center gap-1">
                                <AlertTriangle size={11} className="shrink-0" />
                                <span>신규 중 객관식 뱅크 미등록 {syncPreview.missingChoiceBankCount}문항</span>
                              </div>
                            )}
                          </div>
                        ) : null}

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleSyncUpsertPublishedBook(false)}
                            disabled={
                              savingBook ||
                              syncPreviewLoading ||
                              !syncPreview ||
                              (syncPreview.addedUnitsCount === 0 && syncPreview.addedItemCount === 0)
                            }
                            className="flex-1 py-1.5 px-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white rounded-xl text-[11px] font-black transition-colors flex items-center justify-center gap-1 cursor-pointer disabled:cursor-not-allowed"
                          >
                            <GitBranch size={12} />
                            <span>
                              {syncPreview &&
                              (syncPreview.addedUnitsCount > 0 || syncPreview.addedItemCount > 0)
                                ? `전체 비교 업서트 (+${syncPreview.addedItemCount}문항)`
                                : '추가분 없음'}
                            </span>
                          </button>

                          {selectedBankSummary.unitCount > 0 && (
                            <button
                              type="button"
                              onClick={() => handleSyncUpsertPublishedBook(true)}
                              disabled={savingBook}
                              className="py-1.5 px-2 bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-xl text-[11px] font-black cursor-pointer shrink-0"
                              title="체크한 단원/문항만 비교 후 업서트"
                            >
                              선택분 업서트
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 단원 & 문항 선별 트리 */}
          <div className="flex-1 overflow-y-auto max-h-[460px] pr-1 scrollbar-thin">
            {activeBankBook ? (
              activeBankUnits.length > 0 ? (
                renderBankTree(activeBankUnits)
              ) : (
                <div className="py-12 text-center text-xs text-slate-400">
                  단원이 비어있는 교재 DB입니다.
                </div>
              )
            ) : null}
          </div>

          {/* 선별 담기(믹스) 버튼 */}
          {canEdit && activeBankBook && (
            <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2 bg-indigo-50/70 p-3 rounded-2xl">
              <div className="text-xs font-bold text-slate-700">
                선택됨:{' '}
                <strong className="text-indigo-600 font-black">
                  {selectedBankSummary.unitCount}단원 · {selectedBankSummary.itemCount}문항
                </strong>
              </div>
              <button
                type="button"
                onClick={handleAddSelectedToDraft}
                disabled={selectedBankSummary.unitCount === 0}
                className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white rounded-xl text-xs font-black shadow-xs flex items-center gap-1 cursor-pointer disabled:cursor-not-allowed"
              >
                <Scissors size={13} />
                <span>중앙 교재에 담기(믹스)</span>
                <ArrowRight size={13} />
              </button>
            </div>
          )}
        </div>

        {/* ══ 2열(4): 실전 교재 발행 목록 & 구성 편집기 ══ */}
        <div className="xl:col-span-4 bg-white rounded-3xl border border-slate-200 p-5 shadow-xs space-y-4 flex flex-col min-h-[700px]">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h3 className="font-black text-slate-800 text-sm flex items-center gap-2">
              <BookOpen size={16} className="text-indigo-600" />
              <span>2. 실전 교재 구성 &amp; 목록</span>
            </h3>
            <span className="text-[11px] font-black text-slate-500 bg-slate-100 px-2 py-0.5 rounded-md">
              발행 {publishedBooks.length}권
            </span>
          </div>

          {/* 발행된 실전 교재 리스트 (컴팩트 스크롤) */}
          <div className="space-y-2 max-h-[210px] overflow-y-auto pr-1 scrollbar-thin">
            {loadingPublish ? (
              <div className="py-6 text-center text-xs text-slate-400">
                <Loader2 size={16} className="animate-spin inline mr-1.5 text-indigo-600" />
                불러오는 중...
              </div>
            ) : publishedBooks.length === 0 ? (
              <div className="p-4 rounded-2xl bg-slate-50 border border-dashed border-slate-200 text-center text-xs text-slate-400">
                아직 발행된 실전 교재가 없습니다. 좌측에서 DB를 통째로 등록하거나 단원·문항을 담아 생성하세요.
              </div>
            ) : (
              publishedBooks.map((pb) => {
                const badge = getPublishModeBadge(pb.publish_mode);
                const assignedCount = assignments.filter((a) => a.published_textbook_id === pb.id).length;
                const isSelectedForAssign = assignTargetBookId === pb.id;
                const isEditing = editingPublishedId === pb.id;

                return (
                  <div
                    key={pb.id}
                    onClick={() => {
                      setAssignTargetBookId(pb.id);
                      loadBookIntoEditor(pb);
                    }}
                    className={`p-3 rounded-2xl border transition-all cursor-pointer space-y-1.5 ${
                      isSelectedForAssign || isEditing
                        ? 'border-2 border-indigo-500 bg-indigo-50/40 shadow-xs'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap mb-1">
                          <span className={`text-[10px] font-black px-1.5 py-0.5 rounded border ${badge.cls}`}>
                            {badge.label}
                          </span>
                          <span className="text-[10px] font-black bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded">
                            배정 {assignedCount}명
                          </span>
                        </div>
                        <div className="text-xs font-black text-slate-900 truncate">{pb.title}</div>
                        <div className="text-[11px] text-slate-500">
                          {pb.units.length}개 대단원 · {pb.item_count ?? pb.items.length}문항
                        </div>
                      </div>

                      {canEdit && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeletePublishedBook(pb);
                          }}
                          className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                          title="교재 삭제"
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* 현재 편집/조립 중인 교재 구성 */}
          <div className="border-t border-slate-100 pt-3 flex-1 flex flex-col space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-black text-indigo-700">
                {editingPublishedId ? '✏️ 선택한 교재 구성 편집 중' : '✨ 새 실전 교재 조립 중'}
              </span>
              {draftSourceBooks.length > 0 && (
                <span className="text-[10px] font-bold text-slate-500 truncate max-w-[180px]">
                  출처: {draftSourceBooks.map((s) => s.name).join(' + ')}
                </span>
              )}
            </div>

            <div className="space-y-2">
              <input
                type="text"
                placeholder="실전 교재명 입력 (예: [선행반] RPM+쎈 핵심)"
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                disabled={!canEdit}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-black text-slate-800 focus:outline-none focus:bg-white focus:border-indigo-600"
              />
              <input
                type="text"
                placeholder="교재 메모/설명 (선택)"
                value={draftDesc}
                onChange={(e) => setDraftDesc(e.target.value)}
                disabled={!canEdit}
                className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-[11px] font-bold text-slate-700 focus:outline-none focus:bg-white focus:border-indigo-600"
              />
            </div>

            {draftMergeNotice && (
              <div className="px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-[11px] font-bold text-emerald-800 flex items-center justify-between gap-2">
                <span className="truncate">{draftMergeNotice}</span>
                <button
                  type="button"
                  onClick={() => setDraftMergeNotice(null)}
                  className="text-emerald-600 hover:text-emerald-900 font-black cursor-pointer shrink-0"
                >
                  ✕
                </button>
              </div>
            )}

            {canEdit &&
              editingPublishedId &&
              syncPreview &&
              syncPreview.publishedTextbookId === editingPublishedId &&
              (syncPreview.addedUnitsCount > 0 || syncPreview.addedItemCount > 0) && (
                <div className="px-3 py-2 rounded-xl bg-indigo-50 border border-indigo-200 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-indigo-800 truncate">
                    원본 DB 신규 +{syncPreview.addedUnitsCount}단원 · +{syncPreview.addedItemCount}문항 감지
                  </span>
                  <button
                    type="button"
                    onClick={() => handleSyncUpsertPublishedBook(false)}
                    disabled={savingBook}
                    className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-[10px] font-black cursor-pointer shrink-0"
                  >
                    바로 업서트
                  </button>
                </div>
              )}

            <div className="flex-1 overflow-y-auto max-h-[260px] pr-1 scrollbar-thin">
              {draftUnits.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-400 bg-slate-50 rounded-2xl border border-dashed border-slate-200 px-3">
                  좌측 즐겨찾기 풀에서 단원·문항을 체크하고 <strong>[중앙 교재에 담기(믹스)]</strong>를 누르세요. 여러 교재 DB에서 계속 추가해 믹스할 수 있습니다.
                </div>
              ) : (
                renderDraftUnitTree(draftUnits)
              )}
            </div>

            {canEdit && (
              <button
                type="button"
                onClick={handleSaveDraftBook}
                disabled={savingBook || draftUnits.length === 0}
                className="w-full py-2.5 bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700 disabled:opacity-40 text-white rounded-2xl text-xs font-black shadow-md shadow-indigo-200 flex items-center justify-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
              >
                {savingBook ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                <span>
                  {editingPublishedId
                    ? `변경사항 저장 (${draftItems.length}문항)`
                    : `실전 교재로 발행 (${draftItems.length}문항)`}
                </span>
              </button>
            )}
          </div>
        </div>

        {/* ══ 3열(4): 학년 무관 학생 배정 ══ */}
        <div className="xl:col-span-4 bg-white rounded-3xl border border-slate-200 p-5 shadow-xs space-y-4 flex flex-col min-h-[700px]">
          <div className="border-b border-slate-100 pb-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-black text-slate-800 text-sm flex items-center gap-2">
                <Users size={16} className="text-indigo-600" />
                <span>3. 학년 무관 학생 배정</span>
              </h3>
              <span className="text-[10px] font-black bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-0.5 rounded-md">
                학년 제한 없음
              </span>
            </div>

            <div className="p-2.5 rounded-xl bg-gradient-to-r from-indigo-50 to-purple-50 border border-indigo-200 text-xs">
              {activeAssignBook ? (
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[10px] font-black text-indigo-600">현재 배정 대상 교재</div>
                    <div className="font-black text-slate-900 truncate">{activeAssignBook.title}</div>
                  </div>
                  <span className="text-[11px] font-black bg-white text-indigo-700 px-2 py-1 rounded-lg border border-indigo-200 shrink-0">
                    {checkedStudentIds.size}명 선택
                  </span>
                </div>
              ) : (
                <span className="text-slate-500 font-bold">
                  중앙에서 발행된 교재를 선택하면 학년 무관 배정을 진행할 수 있습니다.
                </span>
              )}
            </div>

            {/* 검색 & 학년 필터 */}
            <div className="relative">
              <Search size={13} className="absolute left-3 top-2.5 text-slate-400" />
              <input
                type="text"
                placeholder="학생 이름 또는 학년 검색..."
                value={assignSearchKeyword}
                onChange={(e) => setAssignSearchKeyword(e.target.value)}
                className="w-full pl-8 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 focus:outline-none focus:bg-white focus:border-indigo-600"
              />
            </div>

            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1 flex-wrap">
                {GRADES.map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setAssignGradeFilter(g)}
                    className={`px-2 py-1 rounded-lg text-[11px] font-black transition-colors cursor-pointer ${
                      assignGradeFilter === g
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {g}
                  </button>
                ))}
              </div>
              {canEdit && activeAssignBook && (
                <div className="flex items-center gap-1.5 text-[11px] font-bold">
                  <button
                    type="button"
                    onClick={() => {
                      setCheckedStudentIds((prev) => {
                        const next = new Set(prev);
                        filteredStudents.forEach((s) => next.add(s.id));
                        return next;
                      });
                    }}
                    className="text-indigo-600 hover:underline cursor-pointer"
                  >
                    표시 전체선택
                  </button>
                  <span className="text-slate-300">|</span>
                  <button
                    type="button"
                    onClick={() => {
                      setCheckedStudentIds((prev) => {
                        const next = new Set(prev);
                        filteredStudents.forEach((s) => next.delete(s.id));
                        return next;
                      });
                    }}
                    className="text-rose-500 hover:underline cursor-pointer"
                  >
                    해제
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* 학생 체크리스트 */}
          <div className="flex-1 overflow-y-auto max-h-[430px] pr-1 space-y-1.5 scrollbar-thin">
            {filteredStudents.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-400">
                검색 조건에 맞는 학생이 없습니다.
              </div>
            ) : (
              filteredStudents.map((stu) => {
                const isChecked = checkedStudentIds.has(stu.id);
                const myAssignedBookCount = assignments.filter((a) => a.student_id === stu.id).length;

                return (
                  <div
                    key={stu.id}
                    onClick={() => {
                      if (canEdit && activeAssignBook) handleToggleStudentAssign(stu.id);
                    }}
                    className={`flex items-center justify-between p-2.5 rounded-xl border transition-all ${
                      activeAssignBook && canEdit ? 'cursor-pointer' : 'opacity-70'
                    } ${
                      isChecked
                        ? 'bg-indigo-50/90 border-indigo-300 shadow-2xs'
                        : 'bg-white border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {isChecked ? (
                        <CheckSquare size={15} className="text-indigo-600 fill-indigo-100 shrink-0" />
                      ) : (
                        <Square size={15} className="text-slate-300 shrink-0" />
                      )}
                      <span className="text-xs font-black text-slate-800 truncate">{stu.name}</span>
                      <span
                        className={`text-[10px] font-black px-2 py-0.5 rounded-md border shrink-0 ${getGradeBadgeColor(
                          stu.grade
                        )}`}
                      >
                        {stu.grade}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {myAssignedBookCount > 0 && (
                        <span className="text-[10px] font-bold text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">
                          보유 {myAssignedBookCount}권
                        </span>
                      )}
                      {onOpenStudentAnalytics && myAssignedBookCount > 0 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenStudentAnalytics(stu.id, activeAssignBook?.id);
                          }}
                          className="text-[10px] font-black text-indigo-600 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 px-1.5 py-0.5 rounded cursor-pointer"
                          title="학생별 교재 및 학습지 바로가기"
                        >
                          📊 교재·학습지
                        </button>
                      )}
                      {isChecked && (
                        <span className="text-[10px] font-black text-emerald-700 bg-emerald-100 px-1.5 py-0.5 rounded">
                          배정 선택
                        </span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {canEdit && (
            <button
              type="button"
              onClick={handleSaveAssignments}
              disabled={savingAssign || !activeAssignBook}
              className="w-full py-3 bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700 disabled:opacity-40 text-white rounded-2xl text-xs font-black shadow-lg shadow-indigo-200 flex items-center justify-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
            >
              {savingAssign ? <Loader2 size={15} className="animate-spin" /> : <GraduationCap size={16} />}
              <span>
                {activeAssignBook
                  ? `선택한 ${checkedStudentIds.size}명에게 교재 배정 저장`
                  : '배정할 교재를 먼저 선택하세요'}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* ── 단원명 수정 모달 ── */}
      {renameUnitModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-6 max-w-md w-full shadow-2xl space-y-4">
            <h3 className="text-base font-black text-slate-800">단원명 수정</h3>
            <input
              type="text"
              value={renameUnitModal.name}
              onChange={(e) => setRenameUnitModal({ ...renameUnitModal, name: e.target.value })}
              className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:border-indigo-600"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenameUnitModal(null)}
                className="px-4 py-2 border border-slate-200 rounded-xl text-xs font-bold text-slate-600 cursor-pointer"
              >
                취소
              </button>
              <button
                type="button"
                onClick={() => {
                  if (renameUnitModal.name.trim()) {
                    setDraftUnits((prev) =>
                      renameUnitInTree(prev, renameUnitModal.id, renameUnitModal.name.trim())
                    );
                  }
                  setRenameUnitModal(null);
                }}
                className="px-4 py-2 bg-indigo-600 text-white rounded-xl text-xs font-black cursor-pointer"
              >
                적용
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── 문항 미리보기 모달 ── */}
      {previewFileId && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-[#0f172a] border border-white/10 rounded-[32px] w-full max-w-4xl h-[85vh] flex flex-col shadow-3xl overflow-hidden">
            <div className="p-4 border-b border-white/10 flex items-center justify-between bg-white/5">
              <span className="text-sm font-black text-white flex items-center gap-2">
                <Eye size={16} className="text-indigo-400" />
                <span>문항 미리보기</span>
              </span>
              <button
                onClick={() => {
                  setPreviewFileId(null);
                  setPreviewHtml(null);
                }}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-rose-500 text-slate-300 hover:text-white flex items-center justify-center font-bold transition-colors cursor-pointer"
              >
                ✕
              </button>
            </div>
            <div className="flex-1 bg-white p-4 overflow-hidden relative">
              {previewLoading && (
                <div className="absolute inset-0 flex items-center justify-center bg-white/80 z-10">
                  <Loader2 size={36} className="animate-spin text-indigo-600" />
                </div>
              )}
              {previewHtml && <iframe srcDoc={previewHtml} className="w-full h-full border-0 rounded-2xl" title="Preview" />}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
