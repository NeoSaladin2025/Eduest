'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Clock,
  Eye,
  FileText,
  Filter,
  Gem,
  HardDrive,
  Layers,
  Loader2,
  Maximize2,
  Minimize2,
  Printer,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Square,
  Trash2,
  User,
  X,
} from 'lucide-react';
import {
  MasteryTier,
  PublishedTextbook,
  PublishedTextbookItem,
  SimpleStudentOption,
  StudentQuestionStatClient,
  TextbookAssignment,
} from '@/lib/textbookPublishTypes';
import { TextbookUnit } from '@/lib/textbookTypes';
import { getUnitShortDepthLabel } from '@/lib/textbookTreeUtils';
import {
  CachedStudentAnalyticsEntry,
  getCachedStudentAnalytics,
  setCachedStudentAnalytics,
} from '@/lib/teacherAnalyticsCache';
import { ExamPaper, ExamQuestion } from '@/app/api/test2/exam/route';
import { TreasureConfig } from '@/app/teacher/exammgr/treasureTypes';
import ExamPrintModal from '@/app/teacher/exammgr/ExamPrintModal';

const GRADES = ['전체', '중1', '중2', '중3', '고1', '고2', '고3'];
const MIN_ATTEMPTS_FOR_MASTER = 3;

export interface ComputedItemMastery {
  item: PublishedTextbookItem;
  stat: StudentQuestionStatClient | null;
  correctCount: number;
  wrongCount: number;
  totalAttempts: number;
  accuracyRate: number | null;
  tier: MasteryTier;
  lastSolvedAt: string | null;
}

function classifyItemMastery(
  item: PublishedTextbookItem,
  stat: StudentQuestionStatClient | null
): ComputedItemMastery {
  const correctCount = stat?.correct_count || 0;
  const wrongCount = stat?.wrong_count || 0;
  const totalAttempts = correctCount + wrongCount;

  if (totalAttempts === 0) {
    return {
      item,
      stat,
      correctCount: 0,
      wrongCount: 0,
      totalAttempts: 0,
      accuracyRate: null,
      tier: 'unsolved',
      lastSolvedAt: null,
    };
  }

  const accuracyRate = Math.round((correctCount / totalAttempts) * 100);
  let tier: MasteryTier;

  if (accuracyRate < 40) {
    tier = 'weak';
  } else if (accuracyRate < 80) {
    tier = 'caution';
  } else if (totalAttempts < MIN_ATTEMPTS_FOR_MASTER) {
    // 1~2회만 맞은 문제는 초록 마스터에서 제외하고 파랑 '검증중(3회 미만)'으로 분리
    tier = 'verifying';
  } else {
    tier = 'master';
  }

  return {
    item,
    stat,
    correctCount,
    wrongCount,
    totalAttempts,
    accuracyRate,
    tier,
    lastSolvedAt: stat?.last_solved_at || null,
  };
}

function getTierTileClasses(tier: MasteryTier, isSelected: boolean): string {
  const ring = isSelected ? 'ring-2 ring-indigo-600 shadow-md scale-[1.02]' : '';
  switch (tier) {
    case 'master':
      return `bg-emerald-50 border-emerald-300 text-emerald-900 hover:bg-emerald-100/80 ${ring}`;
    case 'verifying':
      return `bg-sky-50 border-sky-300 text-sky-900 hover:bg-sky-100/80 ${ring}`;
    case 'caution':
      return `bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100/80 ${ring}`;
    case 'weak':
      return `bg-rose-50 border-rose-300 text-rose-900 hover:bg-rose-100/80 ${ring}`;
    default:
      return `bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100 ${ring}`;
  }
}

function getTierBadgeMeta(tier: MasteryTier): { label: string; cls: string; dot: string } {
  switch (tier) {
    case 'master':
      return {
        label: '🟢 마스터 (3회+)',
        cls: 'bg-emerald-100 text-emerald-700 border-emerald-200',
        dot: 'bg-emerald-500',
      };
    case 'verifying':
      return {
        label: '🔵 검증중 (3회 미만)',
        cls: 'bg-sky-100 text-sky-700 border-sky-200',
        dot: 'bg-sky-500',
      };
    case 'caution':
      return {
        label: '🟡 주의 (40~79%)',
        cls: 'bg-amber-100 text-amber-800 border-amber-200',
        dot: 'bg-amber-500',
      };
    case 'weak':
      return {
        label: '🔴 취약 (0~39%)',
        cls: 'bg-rose-100 text-rose-700 border-rose-200',
        dot: 'bg-rose-500',
      };
    default:
      return {
        label: '⬜ 미풀이',
        cls: 'bg-slate-100 text-slate-600 border-slate-200',
        dot: 'bg-slate-400',
      };
  }
}

function formatKoreanDateTime(iso: string | null): string {
  if (!iso) return '미풀이';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '미풀이';
  const now = new Date();
  const diffDays = Math.floor((now.getTime() - d.getTime()) / (1000 * 60 * 60 * 24));
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const suffix = diffDays <= 0 ? '오늘' : `${diffDays}일 전`;
  return `${y}.${m}.${day} (${suffix})`;
}

function formatShortTime(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${m}.${day} ${hh}:${mm}`;
}

export default function TextbookAnalyticsMain({
  canEdit = true,
  initialStudentId,
  initialBookId,
}: {
  canEdit?: boolean;
  initialStudentId?: string | null;
  initialBookId?: string | null;
} = {}) {
  // ── 1. 학생 목록 & 배정 인덱스 (초기 경량 로드) ──
  const [students, setStudents] = useState<SimpleStudentOption[]>([]);
  const [allAssignments, setAllAssignments] = useState<TextbookAssignment[]>([]);
  const [loadingInit, setLoadingInit] = useState<boolean>(true);
  const [gradeFilter, setGradeFilter] = useState<string>('전체');
  const [studentSearch, setStudentSearch] = useState<string>('');
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(initialStudentId || null);

  // ── 2. 선택된 학생의 교재 & 통합 정·오답 원장 (로컬 캐시 연동) ──
  const [studentBooks, setStudentBooks] = useState<PublishedTextbook[]>([]);
  const [ledgerRecords, setLedgerRecords] = useState<Record<string, StudentQuestionStatClient>>({});
  const [lastEventAt, setLastEventAt] = useState<string | null>(null);
  const [syncedAt, setSyncedAt] = useState<string | null>(null);
  const [isFromCache, setIsFromCache] = useState<boolean>(false);
  const [syncingStudent, setSyncingStudent] = useState<boolean>(false);

  // ── 3. 교재/단원/문항/필터 상태 ──
  const [selectedBookId, setSelectedBookId] = useState<string | null>(initialBookId || null);
  const [selectedUnitId, setSelectedUnitId] = useState<string | null>(null);
  const [collapsedUnits, setCollapsedUnits] = useState<Set<string>>(new Set());
  const [tierFilter, setTierFilter] = useState<'all' | MasteryTier>('all');
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);

  // ── 4. 클릭형 문제/해설 보기 & 최대화 상태 (자동 열림 금지!) ──
  const [viewerMode, setViewerMode] = useState<'closed' | 'problem' | 'solution'>('closed');
  const [viewerContent, setViewerContent] = useState<string | null>(null);
  const [viewerLoading, setViewerLoading] = useState<boolean>(false);
  const [isViewerMaximized, setIsViewerMaximized] = useState<boolean>(false);
  const contentMemCacheRef = React.useRef<Map<string, string>>(new Map());

  // ── 5. 맞춤 학습지 장바구니 & 보물회수 / 출력 상태 ──
  const [worksheetCart, setWorksheetCart] = useState<PublishedTextbookItem[]>([]);
  const [worksheetTitle, setWorksheetTitle] = useState<string>('');
  const [treasureEnabled, setTreasureEnabled] = useState<boolean>(false);
  const [treasureRounds, setTreasureRounds] = useState<number>(3);
  const [treasureBaseMin, setTreasureBaseMin] = useState<number>(20);
  const [treasurePercentRed, setTreasurePercentRed] = useState<number>(10);
  const [treasureShuffle, setTreasureShuffle] = useState<boolean>(true);
  const [installmentEnabled, setInstallmentEnabled] = useState<boolean>(false);

  const [buildingWorksheet, setBuildingWorksheet] = useState<boolean>(false);
  const [printModalExam, setPrintModalExam] = useState<ExamPaper | null>(null);

  // 외부 숏컷 변경 시 즉시 반영
  useEffect(() => {
    if (initialStudentId) setSelectedStudentId(initialStudentId);
    if (initialBookId) setSelectedBookId(initialBookId);
  }, [initialStudentId, initialBookId]);

  // ── 초기화: 학생 명단 + 교재 배정 현황 ──
  useEffect(() => {
    let cancelled = false;
    setLoadingInit(true);
    fetch('/api/textbook/publish?mode=teacher_analytics_init')
      .then((res) => res.json())
      .then((data) => {
        if (cancelled || !data?.success) return;
        const stuList: SimpleStudentOption[] = data.students || [];
        const assigns: TextbookAssignment[] = data.assignments || [];
        setStudents(stuList);
        setAllAssignments(assigns);

        if (!initialStudentId) {
          const firstAssignedStuId = assigns[0]?.student_id || stuList[0]?.id || null;
          setSelectedStudentId((prev) => prev || firstAssignedStuId);
        }
      })
      .catch((e) => console.error('Analytics init error:', e))
      .finally(() => {
        if (!cancelled) setLoadingInit(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // ── 학생 로드: 로컬 IndexedDB 캐시 우선 조회 -> 미존재 시에만 DB 1회 fetch ──
  const syncStudentFromServer = async (studentId: string, sinceIso?: string | null) => {
    setSyncingStudent(true);
    try {
      const qs = new URLSearchParams({
        mode: 'teacher_analytics',
        studentId,
      });
      if (sinceIso) qs.set('since', sinceIso);

      const res = await fetch(`/api/textbook/publish?${qs.toString()}`);
      const data = await res.json();
      if (!data?.success) {
        alert(data?.error || '학생 분석 데이터를 불러오지 못했습니다.');
        return;
      }

      const books: PublishedTextbook[] = data.textbooks || [];
      const assigns: TextbookAssignment[] = data.assignments || [];
      const ledger = data.ledger || {};
      const nowSynced = data.syncedAt || new Date().toISOString();

      let nextRecords: Record<string, StudentQuestionStatClient> = ledgerRecords;
      if (!ledger.upToDate && ledger.records) {
        nextRecords = ledger.records;
      } else if (ledger.upToDate) {
        const cached = await getCachedStudentAnalytics(studentId);
        if (cached) nextRecords = cached.records;
      }

      const entry: CachedStudentAnalyticsEntry = {
        studentId,
        textbooks: books,
        assignments: assigns,
        records: nextRecords,
        lastEventAt: ledger.lastEventAt || sinceIso || null,
        syncedAt: nowSynced,
      };
      await setCachedStudentAnalytics(entry);

      setStudentBooks(books);
      setLedgerRecords(nextRecords);
      setLastEventAt(entry.lastEventAt);
      setSyncedAt(nowSynced);
      setIsFromCache(false);

      if (books.length > 0) {
        const preferred =
          initialBookId && books.some((b) => b.id === initialBookId)
            ? initialBookId
            : books.some((b) => b.id === selectedBookId)
            ? selectedBookId!
            : books[0].id;
        setSelectedBookId(preferred);
      } else {
        setSelectedBookId(null);
      }
    } catch (e) {
      console.error('Sync student analytics error:', e);
      alert('동기화 중 네트워크 오류가 발생했습니다.');
    } finally {
      setSyncingStudent(false);
    }
  };

  useEffect(() => {
    if (!selectedStudentId) return;
    let cancelled = false;

    setWorksheetCart([]);
    setViewerMode('closed');
    setViewerContent(null);
    setSelectedItemId(null);

    (async () => {
      const cached = await getCachedStudentAnalytics(selectedStudentId);
      if (cancelled) return;

      if (cached) {
        setStudentBooks(cached.textbooks);
        setLedgerRecords(cached.records);
        setLastEventAt(cached.lastEventAt);
        setSyncedAt(cached.syncedAt);
        setIsFromCache(true);

        if (cached.textbooks.length > 0) {
          const preferred =
            initialBookId && cached.textbooks.some((b) => b.id === initialBookId)
              ? initialBookId
              : cached.textbooks[0].id;
          setSelectedBookId(preferred);
        } else {
          setSelectedBookId(null);
        }
      } else {
        await syncStudentFromServer(selectedStudentId, null);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [selectedStudentId]);

  const currentStudent = useMemo(
    () => students.find((s) => s.id === selectedStudentId) || null,
    [students, selectedStudentId]
  );

  const filteredStudents = useMemo(() => {
    const kw = studentSearch.trim().toLowerCase();
    return students
      .filter((s) => {
        if (gradeFilter !== '전체' && !s.grade.startsWith(gradeFilter)) return false;
        if (kw && !s.name.toLowerCase().includes(kw) && !s.grade.toLowerCase().includes(kw)) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const aBooks = allAssignments.filter((as) => as.student_id === a.id).length;
        const bBooks = allAssignments.filter((as) => as.student_id === b.id).length;
        if (aBooks !== bBooks) return bBooks - aBooks;
        return a.name.localeCompare(b.name, 'ko');
      });
  }, [students, gradeFilter, studentSearch, allAssignments]);

  const activeBook = useMemo(
    () => studentBooks.find((b) => b.id === selectedBookId) || studentBooks[0] || null,
    [studentBooks, selectedBookId]
  );

  // 교재 변경 시 문항이 있는 첫 단원 자동 선택
  function findFirstUnitWithItems(
    units: TextbookUnit[],
    items: PublishedTextbookItem[]
  ): TextbookUnit | null {
    const hasSet = new Set(items.map((i) => i.unit_id));
    for (const u of units) {
      if (hasSet.has(u.id)) return u;
      if (u.children?.length) {
        const found = findFirstUnitWithItems(u.children, items);
        if (found) return found;
      }
    }
    return units[0] || null;
  }

  useEffect(() => {
    if (!activeBook) {
      setSelectedUnitId(null);
      return;
    }
    const firstUnit = findFirstUnitWithItems(activeBook.units || [], activeBook.items || []);
    setSelectedUnitId(firstUnit?.id || null);
    setSelectedItemId(null);
    setViewerMode('closed');
    setViewerContent(null);
    setTierFilter('all');
    if (currentStudent && firstUnit) {
      setWorksheetTitle(`[${currentStudent.name}] ${firstUnit.name} 보충 학습지`);
    }
  }, [activeBook?.id]);

  // 현재 단원 문항 + 통합 원장 기반 5색 등급 산출
  const activeUnitMasteryList = useMemo<ComputedItemMastery[]>(() => {
    if (!activeBook || !selectedUnitId) return [];
    return (activeBook.items || [])
      .filter((i) => i.unit_id === selectedUnitId)
      .sort((a, b) => (a.order_index || 0) - (b.order_index || 0))
      .map((item) => classifyItemMastery(item, ledgerRecords[item.drive_id] || null));
  }, [activeBook, selectedUnitId, ledgerRecords]);

  // 단원별 등급 카운트 & 평균 정답률
  const unitStatsSummary = useMemo(() => {
    const counts: Record<MasteryTier, number> = {
      master: 0,
      verifying: 0,
      caution: 0,
      weak: 0,
      unsolved: 0,
    };
    let solvedQuestions = 0;
    let totalCorrect = 0;
    let totalAttemptsAll = 0;

    for (const entry of activeUnitMasteryList) {
      counts[entry.tier] += 1;
      if (entry.totalAttempts > 0) {
        solvedQuestions += 1;
        totalCorrect += entry.correctCount;
        totalAttemptsAll += entry.totalAttempts;
      }
    }
    const avgAccuracy =
      totalAttemptsAll > 0 ? Math.round((totalCorrect / totalAttemptsAll) * 100) : null;

    return {
      total: activeUnitMasteryList.length,
      solvedQuestions,
      counts,
      avgAccuracy,
    };
  }, [activeUnitMasteryList]);

  const filteredGridEntries = useMemo(() => {
    if (tierFilter === 'all') return activeUnitMasteryList;
    return activeUnitMasteryList.filter((e) => e.tier === tierFilter);
  }, [activeUnitMasteryList, tierFilter]);

  const selectedEntry = useMemo(() => {
    if (!selectedItemId) return activeUnitMasteryList[0] || null;
    return (
      activeUnitMasteryList.find((e) => e.item.id === selectedItemId) ||
      activeUnitMasteryList[0] ||
      null
    );
  }, [activeUnitMasteryList, selectedItemId]);

  // 단원 변경 시 선택 문항 초기화 & 해설 자동 열림 방지
  useEffect(() => {
    setSelectedItemId(activeUnitMasteryList[0]?.item.id || null);
    setViewerMode('closed');
    setViewerContent(null);
  }, [selectedUnitId]);

  // ── 클릭 시에만 문제/해설 로드 (로컬 메모리 캐시 포함) ──
  const handleOpenViewer = async (mode: 'problem' | 'solution') => {
    if (!selectedEntry) return;
    if (viewerMode === mode) {
      setViewerMode('closed');
      setViewerContent(null);
      return;
    }

    const item = selectedEntry.item;
    const isProblemImg = mode === 'problem' && Boolean(item.question_image_drive_id);
    const targetDriveId = isProblemImg ? item.question_image_drive_id! : item.drive_id;
    const fileType = isProblemImg ? 'image' : 'html';
    const cacheKey = `${targetDriveId}_${fileType}`;

    setViewerMode(mode);
    const cached = contentMemCacheRef.current.get(cacheKey);
    if (cached) {
      setViewerContent(cached);
      return;
    }

    setViewerLoading(true);
    setViewerContent(null);
    try {
      const res = await fetch(
        `/api/drive/library/file?fileId=${encodeURIComponent(targetDriveId)}&type=${fileType}`
      );
      const data = await res.json();
      if (data?.success && data.data) {
        contentMemCacheRef.current.set(cacheKey, data.data);
        setViewerContent(data.data);
      }
    } catch (e) {
      console.error('Failed to load problem/solution:', e);
    } finally {
      setViewerLoading(false);
    }
  };

  // ── 학습지 장바구니 조작 ──
  const cartIdSet = useMemo(() => new Set(worksheetCart.map((i) => i.id)), [worksheetCart]);

  const toggleCartItem = (item: PublishedTextbookItem) => {
    setWorksheetCart((prev) => {
      if (prev.some((x) => x.id === item.id)) {
        return prev.filter((x) => x.id !== item.id);
      }
      return [...prev, item];
    });
  };

  const addTierToCart = (targetTier: MasteryTier | 'all') => {
    const targets = activeUnitMasteryList
      .filter((e) => targetTier === 'all' || e.tier === targetTier)
      .map((e) => e.item);
    if (targets.length === 0) {
      alert('현재 단원에서 해당 등급의 문항이 없습니다.');
      return;
    }
    setWorksheetCart((prev) => {
      const seen = new Set(prev.map((x) => x.id));
      const additions = targets.filter((t) => !seen.has(t.id));
      return [...prev, ...additions];
    });
  };

  // ── 선택된 문항으로 ExamPaper 생성 (인쇄 또는 학생 '학습지' 배정 공용) ──
  async function extractCartToExamQuestions(): Promise<ExamQuestion[]> {
    const filesPayload = worksheetCart.map((item) => ({
      drive_id: item.drive_id,
      name: item.name,
      question_image_drive_id: item.question_image_drive_id || null,
      folder_name: item.folder_name || null,
      question_number: item.question_number ?? null,
      display_name: item.display_name || null,
    }));

    const res = await fetch('/api/test2/extract-questions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ files: filesPayload }),
    });
    const data = await res.json();
    if (!data?.success || !Array.isArray(data.questions)) {
      throw new Error(data?.error || '문항 추출에 실패했습니다.');
    }

    return data.questions.map((q: any, idx: number) => ({
      id: q.id || `wq_${idx + 1}_${Date.now()}`,
      drive_id: q.drive_id,
      name: q.name,
      image_url: q.image_url || '',
      answer: String(q.answer ?? ''),
      raw_answer: String(q.raw_answer ?? ''),
      solution_drive_id: q.solution_drive_id || q.drive_id,
      points: data.questions.length > 0 ? Math.floor(1000 / data.questions.length) / 10 : 0,
      folder_name: q.folder_name || null,
      question_number: q.question_number ?? idx + 1,
      display_name: q.display_name || null,
      is_descriptive: Boolean(q.is_descriptive),
      question_type: q.question_type,
      sub_questions: q.sub_questions,
      question_html: q.question_html,
      choices: q.choices,
      original_short_answer: q.original_short_answer,
    }));
  }

  function buildTreasureConfigForWorksheet(questions: ExamQuestion[]): TreasureConfig | undefined {
    if (!treasureEnabled) return undefined;
    const chunkSize = 5;
    const sets = [];
    if (installmentEnabled) {
      for (let i = 0; i < questions.length; i += chunkSize) {
        const chunk = questions.slice(i, i + chunkSize);
        sets.push({
          set_index: sets.length,
          question_ids: chunk.map((q) => q.id),
          rounds: treasureRounds,
        });
      }
    }

    return {
      enabled: true,
      total_rounds: treasureRounds,
      enable_shuffle: treasureShuffle,
      time_attack_mode: 'percent',
      base_duration_min: treasureBaseMin,
      percent_reduction: treasurePercentRed,
      ...(installmentEnabled && sets.length > 0
        ? {
            installment: {
              enabled: true,
              chunk_size: chunkSize,
              default_rounds_per_set: treasureRounds,
              recall_mode: 'per_set',
              recall_pool_count: 1,
              recall_twin_mode: 'same',
              unlock_mode: 'sequential',
              show_recall_badge: true,
              sets,
            },
          }
        : {}),
    };
  }

  // 🖨️ A4 학습지 인쇄 / PDF 출력
  const handlePrintWorksheet = async () => {
    if (worksheetCart.length === 0) {
      alert('학습지에 담을 문항을 1개 이상 선택해주세요.');
      return;
    }
    const title =
      worksheetTitle.trim() ||
      `[${currentStudent?.name || '학생'}] 맞춤 보충 학습지`;

    setBuildingWorksheet(true);
    try {
      const questions = await extractCartToExamQuestions();
      const tCfg = buildTreasureConfigForWorksheet(questions);
      const tempPaper: ExamPaper = {
        id: `ws_print_${Date.now()}`,
        title,
        grade: currentStudent?.grade || '공통',
        duration_min: treasureEnabled ? treasureBaseMin : 0,
        questions,
        assigned_student_ids: selectedStudentId ? [selectedStudentId] : [],
        is_treasure_hunt: treasureEnabled,
        paper_category: 'worksheet',
        treasure_config: tCfg,
        target_student_id: selectedStudentId || undefined,
        target_student_name: currentStudent?.name || undefined,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      setPrintModalExam(tempPaper);
    } catch (e: any) {
      console.error(e);
      alert(e?.message || '인쇄용 학습지 생성 중 오류가 발생했습니다.');
    } finally {
      setBuildingWorksheet(false);
    }
  };

  // 📤 학생 '학습지' 메뉴로 온라인 배정 (일반 / 보물회수 공용)
  const handlePublishWorksheetToStudent = async () => {
    if (!canEdit || !selectedStudentId || worksheetCart.length === 0) {
      alert('대상 학생과 1개 이상의 문항을 선택해주세요.');
      return;
    }
    const rawTitle =
      worksheetTitle.trim() || `[${currentStudent?.name || '학생'}] 맞춤 보충 학습지`;
    const finalTitle = rawTitle.startsWith('[학습지]') ? rawTitle : `[학습지] ${rawTitle}`;

    setBuildingWorksheet(true);
    try {
      const questions = await extractCartToExamQuestions();
      const tCfg = buildTreasureConfigForWorksheet(questions);

      const res = await fetch('/api/test2/exam', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: finalTitle,
          grade: currentStudent?.grade || '공통',
          duration_min: treasureEnabled ? treasureBaseMin : 0,
          questions,
          assigned_student_ids: [selectedStudentId],
          target_student_id: selectedStudentId,
          target_student_name: currentStudent?.name || undefined,
          is_treasure_hunt: treasureEnabled,
          paper_category: 'worksheet',
          treasure_config: tCfg,
        }),
      });
      const data = await res.json();
      if (data?.success) {
        alert(
          `✅ ${currentStudent?.name} 학생의 [학습지] 메뉴에 ${
            treasureEnabled ? `💎 보물회수(${treasureRounds}회차) ` : ''
          }학습지가 배정되었습니다!`
        );
        setWorksheetCart([]);
      } else {
        alert(data?.error || '학습지 배정에 실패했습니다.');
      }
    } catch (e: any) {
      console.error(e);
      alert(e?.message || '학습지 배정 중 오류가 발생했습니다.');
    } finally {
      setBuildingWorksheet(false);
    }
  };

  // 단원 목차 트리 (단원별 5색 요약 포함)
  const unitDirectCountMap = useMemo(() => {
    const map = new Map<string, { total: number; weak: number; verifying: number }>();
    if (!activeBook) return map;
    for (const item of activeBook.items || []) {
      const prev = map.get(item.unit_id) || { total: 0, weak: 0, verifying: 0 };
      const m = classifyItemMastery(item, ledgerRecords[item.drive_id] || null);
      prev.total += 1;
      if (m.tier === 'weak') prev.weak += 1;
      if (m.tier === 'verifying') prev.verifying += 1;
      map.set(item.unit_id, prev);
    }
    return map;
  }, [activeBook, ledgerRecords]);

  const renderUnitSidebar = (units: TextbookUnit[]) => {
    return (
      <div className="space-y-1">
        {units.map((u) => {
          const isCollapsed = collapsedUnits.has(u.id);
          const isActive = selectedUnitId === u.id;
          const info = unitDirectCountMap.get(u.id);
          const hasChildren = u.children && u.children.length > 0;

          return (
            <div key={u.id} className="space-y-1">
              <div
                onClick={() => {
                  setSelectedUnitId(u.id);
                  if (currentStudent) {
                    setWorksheetTitle(`[${currentStudent.name}] ${u.name} 보충 학습지`);
                  }
                }}
                className={`flex items-center justify-between gap-1.5 px-2.5 py-2 rounded-xl cursor-pointer transition-all text-xs ${
                  isActive
                    ? 'bg-indigo-600 text-white font-black shadow-sm'
                    : 'hover:bg-slate-100 text-slate-700 font-bold'
                }`}
              >
                <div className="flex items-center gap-1.5 min-w-0 flex-1">
                  {hasChildren ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setCollapsedUnits((prev) => {
                          const next = new Set(prev);
                          if (next.has(u.id)) next.delete(u.id);
                          else next.add(u.id);
                          return next;
                        });
                      }}
                      className="p-0.5 shrink-0 opacity-70 hover:opacity-100"
                    >
                      {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                    </button>
                  ) : (
                    <span className="w-4 shrink-0" />
                  )}
                  <span
                    className={`text-[10px] px-1.5 py-0.5 rounded font-black shrink-0 ${
                      isActive ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-700'
                    }`}
                  >
                    {getUnitShortDepthLabel(u.depth)}·{u.code}
                  </span>
                  <span className="truncate">{u.name}</span>
                </div>

                {info && info.total > 0 && (
                  <div className="flex items-center gap-1 shrink-0">
                    {info.weak > 0 && (
                      <span
                        className={`text-[9px] font-black px-1 rounded ${
                          isActive ? 'bg-rose-400 text-white' : 'bg-rose-100 text-rose-700'
                        }`}
                      >
                        취약{info.weak}
                      </span>
                    )}
                    <span
                      className={`text-[10px] font-black px-1.5 py-0.5 rounded ${
                        isActive ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      {info.total}
                    </span>
                  </div>
                )}
              </div>

              {hasChildren && !isCollapsed && (
                <div className="pl-3 border-l border-slate-200 ml-3">
                  {renderUnitSidebar(u.children)}
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className="p-6 md:p-8 max-w-[1680px] mx-auto space-y-5 animate-in fade-in duration-300">
      {/* ── 1. 상단 헤더: 학생 선택 + 배정 교재 + 로컬 캐시/최신화 ── */}
      <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-xs space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-600 to-purple-600 text-white flex items-center justify-center shadow-md shadow-indigo-200">
                <BarChart3 size={20} />
              </div>
              <h1 className="text-xl md:text-2xl font-black text-slate-800 tracking-tight">
                학생별 교재 분석
              </h1>
              <span className="text-[11px] font-black bg-indigo-50 text-indigo-700 border border-indigo-200 px-2.5 py-0.5 rounded-full">
                5색 바둑판 · 최소 3회 마스터 · 학습지/보물회수 출력
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              테스트 DB 시험·서술형·학습지 정오답 기록을 통합 추적해 취약 문항을 한눈에 파악하고, 바로 학습지 인쇄 또는 보물회수로 배정합니다.
            </p>
          </div>

          {/* 로컬 캐시 상태 + 수동 최신화 버튼 */}
          <div className="flex items-center gap-2 flex-wrap">
            {syncedAt && (
              <span
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border flex items-center gap-1.5 ${
                  isFromCache
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    : 'bg-indigo-50 border-indigo-200 text-indigo-700'
                }`}
              >
                <HardDrive size={13} />
                <span>
                  {isFromCache ? '로컬 캐시 로드됨' : '방금 동기화됨'} ({formatShortTime(syncedAt)})
                </span>
              </span>
            )}

            <button
              type="button"
              onClick={() => {
                if (selectedStudentId) syncStudentFromServer(selectedStudentId, null);
              }}
              disabled={!selectedStudentId || syncingStudent}
              className="px-4 py-2 bg-slate-900 hover:bg-indigo-600 disabled:opacity-40 text-white rounded-xl text-xs font-black flex items-center gap-1.5 transition-colors cursor-pointer"
              title="DB에서 최신 정·오답 및 교재 배정 내역 동기화"
            >
              <RefreshCw size={13} className={syncingStudent ? 'animate-spin' : ''} />
              <span>{syncingStudent ? '동기화 중...' : '최신화'}</span>
            </button>
          </div>
        </div>

        {/* 학생 선택 & 배정 교재 선택 바 */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pt-3 border-t border-slate-100">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
              {GRADES.map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setGradeFilter(g)}
                  className={`px-2 py-1 rounded-lg text-[11px] font-black cursor-pointer transition-colors ${
                    gradeFilter === g
                      ? 'bg-white text-indigo-600 shadow-2xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {g}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search size={13} className="absolute left-2.5 top-2.5 text-slate-400" />
              <input
                type="text"
                placeholder="학생 검색..."
                value={studentSearch}
                onChange={(e) => setStudentSearch(e.target.value)}
                className="pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 w-36 focus:outline-none focus:border-indigo-500"
              />
            </div>

            <select
              value={selectedStudentId || ''}
              onChange={(e) => setSelectedStudentId(e.target.value)}
              disabled={loadingInit}
              className="px-3 py-1.5 bg-white border-2 border-indigo-200 rounded-xl text-xs font-black text-slate-800 focus:outline-none focus:border-indigo-600 cursor-pointer min-w-[180px]"
            >
              {filteredStudents.map((stu) => {
                const cnt = allAssignments.filter((a) => a.student_id === stu.id).length;
                return (
                  <option key={stu.id} value={stu.id}>
                    {stu.name} ({stu.grade}){cnt > 0 ? ` · 교재 ${cnt}권` : ''}
                  </option>
                );
              })}
            </select>
          </div>

          {/* 해당 학생에게 배정된 교재 탭 */}
          <div className="flex items-center gap-1.5 flex-wrap">
            {studentBooks.length === 0 ? (
              <span className="text-xs font-bold text-slate-400">
                이 학생에게 배정된 교재가 없습니다. (교재 생성 및 배정에서 먼저 배정해 주세요)
              </span>
            ) : (
              studentBooks.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => setSelectedBookId(b.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer border ${
                    activeBook?.id === b.id
                      ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {b.title} ({b.items?.length || 0})
                </button>
              ))
            )}
          </div>
        </div>
      </div>

      {/* ── 2. 메인 분석 & 학습지 워크스페이스 ── */}
      {activeBook && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* ── 좌측: 교재 단원 목차 + 일괄 담기 (3 / 12) ── */}
          <div className="xl:col-span-3 bg-white rounded-3xl border border-slate-200 p-4 shadow-xs space-y-4 flex flex-col">
            <div className="flex items-center justify-between pb-2.5 border-b border-slate-100">
              <h3 className="font-black text-slate-800 text-sm flex items-center gap-1.5">
                <Layers size={15} className="text-indigo-600" />
                <span>교재 단원 목차</span>
              </h3>
              <span className="text-[11px] font-bold text-slate-400">
                {activeBook.units?.length || 0}개 대단원
              </span>
            </div>

            <div className="max-h-[430px] overflow-y-auto pr-1 scrollbar-thin">
              {renderUnitSidebar(activeBook.units || [])}
            </div>

            {/* 단원 내 등급별 일괄 담기 */}
            <div className="pt-3 border-t border-slate-100 space-y-2">
              <div className="text-[11px] font-black text-slate-600">
                현재 단원 등급별 학습지 일괄 담기
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => addTierToCart('weak')}
                  className="px-2.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-black cursor-pointer"
                >
                  🔴 취약 담기 ({unitStatsSummary.counts.weak})
                </button>
                <button
                  type="button"
                  onClick={() => addTierToCart('verifying')}
                  className="px-2.5 py-2 rounded-xl bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 text-[11px] font-black cursor-pointer"
                >
                  🔵 3회 미만 ({unitStatsSummary.counts.verifying})
                </button>
                <button
                  type="button"
                  onClick={() => addTierToCart('caution')}
                  className="px-2.5 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-[11px] font-black cursor-pointer"
                >
                  🟡 주의 담기 ({unitStatsSummary.counts.caution})
                </button>
                <button
                  type="button"
                  onClick={() => addTierToCart('unsolved')}
                  className="px-2.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 text-[11px] font-black cursor-pointer"
                >
                  ⬜ 미풀이 ({unitStatsSummary.counts.unsolved})
                </button>
              </div>
            </div>
          </div>

          {/* ── 우측: 바둑판 히트맵 + 상세 분석 + 맞춤 학습지/인쇄 (9 / 12) ── */}
          <div className="xl:col-span-9 space-y-5">
            {/* 상단 카드: 바둑판 문항 현황표 */}
            <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-xs space-y-4">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="font-black text-slate-800 text-base">
                    🧩 바둑판 문항 현황표 ({unitStatsSummary.total}문제)
                  </h3>
                  <span className="text-[11px] font-black bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-0.5 rounded-full">
                    3회+ 마스터 {unitStatsSummary.counts.master}/{unitStatsSummary.total}
                  </span>
                  <span className="text-[11px] font-black bg-sky-50 text-sky-700 border border-sky-200 px-2 py-0.5 rounded-full">
                    3회 미만 {unitStatsSummary.counts.verifying}
                  </span>
                  {unitStatsSummary.avgAccuracy !== null && (
                    <span className="text-[11px] font-black bg-indigo-50 text-indigo-700 border border-indigo-200 px-2 py-0.5 rounded-full">
                      평균 정답률 {unitStatsSummary.avgAccuracy}%
                    </span>
                  )}
                </div>

                {/* 5색 필터 칩 */}
                <div className="flex items-center gap-1 flex-wrap">
                  {[
                    { id: 'all' as const, label: `전체 ${unitStatsSummary.total}` },
                    { id: 'weak' as const, label: `🔴 취약 ${unitStatsSummary.counts.weak}` },
                    { id: 'caution' as const, label: `🟡 주의 ${unitStatsSummary.counts.caution}` },
                    { id: 'verifying' as const, label: `🔵 3회 미만 ${unitStatsSummary.counts.verifying}` },
                    { id: 'unsolved' as const, label: `⬜ 미풀이 ${unitStatsSummary.counts.unsolved}` },
                    { id: 'master' as const, label: `🟢 마스터 ${unitStatsSummary.counts.master}` },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setTierFilter(f.id)}
                      className={`px-2.5 py-1 rounded-xl text-[11px] font-black cursor-pointer transition-colors ${
                        tierFilter === f.id
                          ? 'bg-slate-800 text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              {filteredGridEntries.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-400">
                  해당 조건에 맞는 문항이 없습니다.
                </div>
              ) : (
                <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-7 lg:grid-cols-8 gap-2.5 max-h-[340px] overflow-y-auto pr-1 scrollbar-thin">
                  {filteredGridEntries.map((entry) => {
                    const isSelected = selectedEntry?.item.id === entry.item.id;
                    const inCart = cartIdSet.has(entry.item.id);
                    const qLabel = entry.item.question_number
                      ? `${entry.item.question_number}번`
                      : entry.item.name.replace(/\.html?$/i, '');

                    return (
                      <div
                        key={entry.item.id}
                        onClick={() => {
                          setSelectedItemId(entry.item.id);
                          setViewerMode('closed');
                          setViewerContent(null);
                        }}
                        className={`relative rounded-2xl border p-2.5 cursor-pointer transition-all flex flex-col justify-between min-h-[82px] select-none ${getTierTileClasses(
                          entry.tier,
                          isSelected
                        )}`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[11px] font-black truncate">{qLabel}</span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleCartItem(entry.item);
                            }}
                            className={`px-1.5 py-0.5 rounded text-[9px] font-black cursor-pointer transition-colors ${
                              inCart
                                ? 'bg-indigo-600 text-white shadow-2xs'
                                : 'bg-white/70 text-slate-500 hover:bg-indigo-600 hover:text-white border border-slate-200/80'
                            }`}
                            title="클릭 시 학습지 장바구니에 담기/빼기"
                          >
                            {inCart ? '✓ 담김' : '+'}
                          </button>
                        </div>

                        <div className="text-lg font-black tracking-tight leading-none my-1">
                          {entry.tier === 'unsolved'
                            ? '-'
                            : entry.tier === 'verifying'
                            ? `${entry.totalAttempts}/${MIN_ATTEMPTS_FOR_MASTER}회`
                            : `${entry.accuracyRate}%`}
                        </div>

                        <div className="text-[10px] font-bold opacity-80">
                          {entry.tier === 'unsolved'
                            ? '미풀이'
                            : `○${entry.correctCount} ✕${entry.wrongCount}`}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* 하단 2분할: 좌(선택 문항 상세 분석 + 클릭형·최대화 해설) / 우(맞춤 학습지 제작 & 출력) */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* ── 하단 좌측: 문항 상세 분석 & 클릭형 해설 (7 / 12) ── */}
              <div className="lg:col-span-7 bg-white rounded-3xl border border-slate-200 p-5 shadow-xs space-y-4">
                {selectedEntry ? (
                  <>
                    <div className="flex items-center justify-between gap-2 flex-wrap border-b border-slate-100 pb-3">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-black text-slate-800">
                          🎯{' '}
                          {selectedEntry.item.question_number
                            ? `${selectedEntry.item.question_number}번`
                            : selectedEntry.item.name}{' '}
                          상세 분석
                        </span>
                        <span
                          className={`text-[10px] font-black px-2 py-0.5 rounded-full border ${
                            getTierBadgeMeta(selectedEntry.tier).cls
                          }`}
                        >
                          {getTierBadgeMeta(selectedEntry.tier).label}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleOpenViewer('problem')}
                          className={`px-3 py-1.5 rounded-xl text-xs font-black border cursor-pointer flex items-center gap-1 transition-colors ${
                            viewerMode === 'problem'
                              ? 'bg-slate-800 text-white border-slate-800'
                              : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          <Eye size={13} />
                          <span>문제 보기</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleOpenViewer('solution')}
                          className={`px-3 py-1.5 rounded-xl text-xs font-black border cursor-pointer flex items-center gap-1 transition-colors ${
                            viewerMode === 'solution'
                              ? 'bg-indigo-600 text-white border-indigo-600'
                              : 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100'
                          }`}
                        >
                          <BookOpen size={13} />
                          <span>{viewerMode === 'solution' ? '해설 닫기' : '해설 보기'}</span>
                        </button>
                        {viewerMode !== 'closed' && (
                          <button
                            type="button"
                            onClick={() => setIsViewerMaximized(true)}
                            className="p-1.5 rounded-xl bg-slate-100 hover:bg-indigo-100 text-slate-700 hover:text-indigo-700 border border-slate-200 cursor-pointer"
                            title="해설창 최대화"
                          >
                            <Maximize2 size={14} />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* 4대 핵심 지표 */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3">
                        <div className="text-[10px] font-bold text-slate-400">최근 풀이일</div>
                        <div className="text-xs font-black text-slate-800 mt-1">
                          {formatKoreanDateTime(selectedEntry.lastSolvedAt)}
                        </div>
                      </div>
                      <div className="bg-emerald-50/70 border border-emerald-200 rounded-2xl p-3">
                        <div className="text-[10px] font-bold text-emerald-700">누적 정답</div>
                        <div className="text-base font-black text-emerald-700 mt-0.5">
                          {selectedEntry.correctCount}회
                        </div>
                      </div>
                      <div className="bg-rose-50/70 border border-rose-200 rounded-2xl p-3">
                        <div className="text-[10px] font-bold text-rose-700">누적 오답</div>
                        <div className="text-base font-black text-rose-700 mt-0.5">
                          {selectedEntry.wrongCount}회
                        </div>
                      </div>
                      <div className="bg-indigo-50/70 border border-indigo-200 rounded-2xl p-3">
                        <div className="text-[10px] font-bold text-indigo-700">
                          정답률 ({selectedEntry.totalAttempts}회 풀이)
                        </div>
                        <div className="text-base font-black text-indigo-700 mt-0.5">
                          {selectedEntry.accuracyRate !== null
                            ? `${selectedEntry.accuracyRate}%`
                            : '-'}
                        </div>
                      </div>
                    </div>

                    {/* 통합 풀이 이력 타임라인 (테스트 DB + 학습지 합산) */}
                    <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3 space-y-1.5">
                      <div className="text-[11px] font-black text-slate-600 flex items-center gap-1.5">
                        <Clock size={12} className="text-indigo-600" />
                        <span>통합 풀이 히스토리 (테스트 DB · 학습지 합산 최근 10건)</span>
                      </div>
                      {selectedEntry.stat?.recent_events &&
                      selectedEntry.stat.recent_events.length > 0 ? (
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {selectedEntry.stat.recent_events.map((ev) => (
                            <span
                              key={ev.event_id}
                              className={`text-[10px] font-bold px-2 py-1 rounded-lg border ${
                                ev.is_correct
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-rose-50 text-rose-700 border-rose-200'
                              }`}
                              title={ev.source_title}
                            >
                              [{ev.source === 'worksheet' ? '학습지' : '테스트'}] {formatShortTime(ev.solved_at)}{' '}
                              {ev.is_correct ? '○' : '✕'}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <div className="text-[11px] text-slate-400">
                          아직 기록된 시험·학습지 풀이 이력이 없습니다.
                        </div>
                      )}
                    </div>

                    {/* 클릭 시에만 열리는 문제/해설 영역 */}
                    {viewerMode === 'closed' ? (
                      <div className="text-[11px] text-slate-400 text-center py-4 bg-slate-50/70 border border-dashed border-slate-200 rounded-2xl">
                        해설 및 문제 원본은 위의 <strong>[문제 보기]</strong> 또는 <strong>[해설 보기]</strong> 버튼을 클릭할 때만 열립니다.
                      </div>
                    ) : (
                      <div className="border border-indigo-200 rounded-2xl overflow-hidden bg-white">
                        <div className="px-3 py-2 bg-indigo-50 border-b border-indigo-100 flex items-center justify-between">
                          <span className="text-xs font-black text-indigo-800">
                            {viewerMode === 'problem' ? '🖼️ 문제 보기' : '📖 해설 및 풀이'}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setIsViewerMaximized(true)}
                              className="px-2.5 py-1 bg-indigo-600 text-white rounded-lg text-[11px] font-black flex items-center gap-1 cursor-pointer"
                            >
                              <Maximize2 size={11} />
                              <span>최대화</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setViewerMode('closed');
                                setViewerContent(null);
                              }}
                              className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                            >
                              <X size={14} />
                            </button>
                          </div>
                        </div>
                        <div className="p-3 min-h-[260px] max-h-[420px] overflow-auto relative flex items-center justify-center">
                          {viewerLoading ? (
                            <Loader2 size={28} className="animate-spin text-indigo-600" />
                          ) : viewerContent ? (
                            viewerMode === 'problem' &&
                            selectedEntry.item.question_image_drive_id ? (
                              <img
                                src={viewerContent}
                                alt={selectedEntry.item.name}
                                className="max-w-full max-h-[380px] object-contain"
                              />
                            ) : (
                              <iframe
                                srcDoc={viewerContent}
                                title="해설"
                                className="w-full h-[380px] border-0"
                              />
                            )
                          ) : (
                            <span className="text-xs text-slate-400">내용을 불러오지 못했습니다.</span>
                          )}
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="py-16 text-center text-xs text-slate-400">
                    상단 바둑판에서 문항을 선택해주세요.
                  </div>
                )}
              </div>

              {/* ── 하단 우측: 맞춤 학습지 생성 · 보물회수 · 출력 (5 / 12) ── */}
              <div className="lg:col-span-5 bg-white rounded-3xl border-2 border-indigo-200 p-5 shadow-xs space-y-4">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <h3 className="font-black text-slate-800 text-sm flex items-center gap-1.5">
                    <FileText size={16} className="text-indigo-600" />
                    <span>맞춤 학습지 제작 &amp; 출력 ({worksheetCart.length}문항)</span>
                  </h3>
                  {worksheetCart.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setWorksheetCart([])}
                      className="text-[11px] font-bold text-rose-500 hover:underline cursor-pointer"
                    >
                      전체 비우기
                    </button>
                  )}
                </div>

                {/* 장바구니 문항 칩 */}
                <div className="max-h-[110px] overflow-y-auto flex flex-wrap gap-1.5 bg-slate-50 border border-slate-200 rounded-2xl p-2.5">
                  {worksheetCart.length === 0 ? (
                    <span className="text-[11px] text-slate-400 py-2 px-1">
                      바둑판 각 칸의 <strong>[+]</strong> 버튼이나 좌측 <strong>[등급별 담기]</strong>로 학습지 문항을 담아주세요.
                    </span>
                  ) : (
                    worksheetCart.map((it) => (
                      <span
                        key={it.id}
                        className="inline-flex items-center gap-1 bg-white border border-indigo-200 text-indigo-800 text-[11px] font-black px-2 py-1 rounded-lg shadow-2xs"
                      >
                        <span>
                          {it.question_number ? `${it.question_number}번` : it.name}
                        </span>
                        <button
                          type="button"
                          onClick={() => toggleCartItem(it)}
                          className="text-slate-400 hover:text-rose-500 cursor-pointer"
                        >
                          ✕
                        </button>
                      </span>
                    ))
                  )}
                </div>

                {/* 학습지 제목 */}
                <div>
                  <label className="text-[11px] font-black text-slate-600 mb-1 block">
                    학습지 제목
                  </label>
                  <input
                    type="text"
                    value={worksheetTitle}
                    onChange={(e) => setWorksheetTitle(e.target.value)}
                    placeholder="예: [김민준] 다항식의 연산 보충 학습지"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-black text-slate-800 focus:outline-none focus:bg-white focus:border-indigo-600"
                  />
                </div>

                {/* 💎 학습지 보물회수 설정 (TEST/학습지 공용 엔진) */}
                <div className="rounded-2xl border border-purple-200 bg-purple-50/40 p-3 space-y-2.5">
                  <label className="flex items-center justify-between cursor-pointer select-none">
                    <span className="text-xs font-black text-purple-900 flex items-center gap-1.5">
                      <Gem size={14} className="text-purple-600" />
                      <span>💎 학습지 보물회수 적용</span>
                    </span>
                    <input
                      type="checkbox"
                      checked={treasureEnabled}
                      onChange={(e) => setTreasureEnabled(e.target.checked)}
                      className="w-4 h-4 accent-purple-600 cursor-pointer"
                    />
                  </label>

                  {treasureEnabled && (
                    <div className="grid grid-cols-3 gap-2 pt-1 border-t border-purple-200/60 text-[11px]">
                      <div>
                        <span className="font-bold text-slate-600 block mb-0.5">회차수</span>
                        <input
                          type="number"
                          min={2}
                          max={10}
                          value={treasureRounds}
                          onChange={(e) => setTreasureRounds(Math.max(2, Number(e.target.value) || 3))}
                          className="w-full px-2 py-1 bg-white border border-purple-200 rounded-lg font-black text-center"
                        />
                      </div>
                      <div>
                        <span className="font-bold text-slate-600 block mb-0.5">1회(분)</span>
                        <input
                          type="number"
                          min={0}
                          value={treasureBaseMin}
                          onChange={(e) => setTreasureBaseMin(Math.max(0, Number(e.target.value) || 0))}
                          className="w-full px-2 py-1 bg-white border border-purple-200 rounded-lg font-black text-center"
                        />
                      </div>
                      <div>
                        <span className="font-bold text-slate-600 block mb-0.5">감소(%)</span>
                        <input
                          type="number"
                          min={0}
                          max={50}
                          value={treasurePercentRed}
                          onChange={(e) => setTreasurePercentRed(Math.max(0, Number(e.target.value) || 0))}
                          className="w-full px-2 py-1 bg-white border border-purple-200 rounded-lg font-black text-center"
                        />
                      </div>

                      <div className="col-span-3 flex items-center justify-between gap-2 pt-1">
                        <label className="flex items-center gap-1.5 font-bold text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={treasureShuffle}
                            onChange={(e) => setTreasureShuffle(e.target.checked)}
                            className="accent-purple-600"
                          />
                          <span>매 회차 문항 셔플</span>
                        </label>
                        <label className="flex items-center gap-1.5 font-bold text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={installmentEnabled}
                            onChange={(e) => setInstallmentEnabled(e.target.checked)}
                            className="accent-purple-600"
                          />
                          <span>5문항 할부·기억소환</span>
                        </label>
                      </div>
                    </div>
                  )}
                </div>

                {/* 실행 버튼 2종: 인쇄/PDF 출력 + 학생 '학습지' 배정 */}
                <div className="space-y-2 pt-1">
                  <button
                    type="button"
                    onClick={handlePrintWorksheet}
                    disabled={buildingWorksheet || worksheetCart.length === 0}
                    className="w-full py-3 bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700 disabled:opacity-40 text-white rounded-2xl text-xs font-black shadow-md shadow-indigo-200 flex items-center justify-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
                  >
                    {buildingWorksheet ? (
                      <Loader2 size={15} className="animate-spin" />
                    ) : (
                      <Printer size={15} />
                    )}
                    <span>A4 학습지 인쇄 / PDF 출력</span>
                  </button>

                  {canEdit && (
                    <button
                      type="button"
                      onClick={handlePublishWorksheetToStudent}
                      disabled={buildingWorksheet || worksheetCart.length === 0 || !selectedStudentId}
                      className="w-full py-2.5 bg-white hover:bg-indigo-50 border-2 border-indigo-200 text-indigo-700 disabled:opacity-40 rounded-2xl text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
                    >
                      <Send size={14} />
                      <span>
                        {treasureEnabled
                          ? `학생 '학습지'로 보물회수(${treasureRounds}회) 배정`
                          : "학생 '학습지' 메뉴로 온라인 배정"}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── 해설/문제 최대화 모달 ── */}
      {isViewerMaximized && viewerMode !== 'closed' && selectedEntry && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-white rounded-[28px] w-full max-w-6xl h-[92vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <BookOpen size={18} className="text-indigo-400" />
                <span className="font-black text-sm">
                  {selectedEntry.item.question_number
                    ? `${selectedEntry.item.question_number}번`
                    : selectedEntry.item.name}{' '}
                  — {viewerMode === 'problem' ? '문제 크게 보기' : '해설 최대화 보기'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setIsViewerMaximized(false)}
                className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-rose-500 text-white text-xs font-black flex items-center gap-1 cursor-pointer"
              >
                <Minimize2 size={14} />
                <span>축소 / 닫기</span>
              </button>
            </div>
            <div className="flex-1 p-4 overflow-auto flex items-center justify-center bg-slate-50">
              {viewerLoading ? (
                <Loader2 size={36} className="animate-spin text-indigo-600" />
              ) : viewerContent ? (
                viewerMode === 'problem' && selectedEntry.item.question_image_drive_id ? (
                  <img
                    src={viewerContent}
                    alt={selectedEntry.item.name}
                    className="max-w-full max-h-full object-contain"
                  />
                ) : (
                  <iframe
                    srcDoc={viewerContent}
                    title="최대화 해설"
                    className="w-full h-full border-0 rounded-2xl bg-white shadow-xs"
                  />
                )
              ) : null}
            </div>
          </div>
        </div>
      )}

      {/* ── A4 학습지 인쇄 / PDF 모달 (기존 ExamPrintModal 재사용) ── */}
      {printModalExam && (
        <ExamPrintModal
          isOpen={Boolean(printModalExam)}
          onClose={() => setPrintModalExam(null)}
          exam={printModalExam}
          students={students}
        />
      )}
    </div>
  );
}
