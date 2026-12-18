'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BarChart3,
  BookOpen,
  Calendar,
  ChevronDown,
  ChevronRight,
  Clock,
  Eye,
  EyeOff,
  FileText,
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
  SlidersHorizontal,
  Tag,
  X,
} from 'lucide-react';
import {
  MasteryTier,
  PublishedTextbook,
  PublishedTextbookItem,
  SimpleStudentOption,
  StudentQuestionStatClient,
  TeacherWorksheetSummary,
  TextbookAssignment,
} from '@/lib/textbookPublishTypes';
import { TextbookUnit } from '@/lib/textbookTypes';
import { findUnitPath, getUnitShortDepthLabel } from '@/lib/textbookTreeUtils';
import {
  CachedStudentAnalyticsEntry,
  getAllCachedBookVersions,
  getCachedStudentAnalytics,
  getCachedTextbooksByIds,
  patchCachedStudentQuestionDetail,
  setCachedStudentAnalytics,
  setCachedTextbooks,
} from '@/lib/teacherAnalyticsCache';
import { ExamPaper, ExamQuestion } from '@/app/api/test2/exam/route';
import { ExamFilterChip } from '@/app/api/test2/filter-chips/route';
import { parseExamRoundAndBaseTitle, TreasureConfig } from '@/app/teacher/exammgr/treasureTypes';
import TreasureConfigPanel from '@/app/teacher/exammgr/TreasureConfigPanel';
import { useTreasureConfigState } from '@/app/teacher/exammgr/useTreasureConfigState';
import ExamPrintModal from '@/app/teacher/exammgr/ExamPrintModal';
import FilterChipBadge from '@/app/teacher/exammgr/FilterChipBadge';
import WorksheetManagementTab from './WorksheetManagementTab';
import { parseQuestionFromHtmlClient } from '@/lib/clientQuestionParser';

const GRADES = ['전체', '중1', '중2', '중3', '고1', '고2', '고3'];
const MIN_ATTEMPTS_FOR_MASTER = 3;
const HOVER_PREVIEW_STORAGE_KEY = 'eduest_textbook_hover_preview_v1';
const HOVER_PREVIEW_TTL_MS = 24 * 60 * 60 * 1000; // 24시간
const HOVER_PREVIEW_DELAY_MS = 500; // 0.5초 디바운스

interface HoverAnchorRect {
  top: number;
  bottom: number;
  left: number;
  right: number;
  width: number;
  height: number;
}

function getHoverPopupStyle(rect: HoverAnchorRect): React.CSSProperties {
  if (typeof window === 'undefined') return {};
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const margin = 12;
  const gap = 14;
  const maxW = Math.min(500, vw - margin * 2);
  const maxH = Math.min(560, Math.floor(vh * 0.72));

  const spaceRight = vw - rect.right - margin;
  const spaceLeft = rect.left - margin;

  // 1순위: 타일 좌/우에 나란히 배치 (해당 타일을 절대 가리지 않음)
  if (spaceRight >= 340 && (spaceRight >= spaceLeft || spaceRight >= maxW)) {
    const width = Math.min(maxW, spaceRight - gap);
    const top = Math.max(margin, Math.min(rect.top - 20, vh - maxH - margin));
    return { left: rect.right + gap, top, width, maxHeight: maxH };
  }
  if (spaceLeft >= 340) {
    const width = Math.min(maxW, spaceLeft - gap);
    const top = Math.max(margin, Math.min(rect.top - 20, vh - maxH - margin));
    return { left: rect.left - gap - width, top, width, maxHeight: maxH };
  }

  // 2순위: 좁은 화면일 때 타일 위/아래에 비중첩 배치
  const spaceBelow = vh - rect.bottom - margin;
  const spaceAbove = rect.top - margin;
  const left = Math.max(margin, Math.min(rect.left, vw - maxW - margin));
  if (spaceBelow >= spaceAbove) {
    return {
      left,
      top: rect.bottom + gap,
      width: maxW,
      maxHeight: Math.max(220, Math.min(maxH, spaceBelow - gap)),
    };
  }
  return {
    left,
    bottom: vh - rect.top + gap,
    width: maxW,
    maxHeight: Math.max(220, Math.min(maxH, spaceAbove - gap)),
  };
}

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

function getDriveProxyFallbackUrl(url: string): string | null {
  const m = url.match(/lh3\.googleusercontent\.com\/d\/([a-zA-Z0-9_-]+)/);
  if (m && m[1]) {
    return `/api/drive/library/file?fileId=${encodeURIComponent(m[1])}&type=image&raw=true`;
  }
  return null;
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
  // ── 1. 학생 목록 & 배정 인덱스 + 공용 필터칩 ──
  const [students, setStudents] = useState<SimpleStudentOption[]>([]);
  const [allAssignments, setAllAssignments] = useState<TextbookAssignment[]>([]);
  const [filterChips, setFilterChips] = useState<ExamFilterChip[]>([]);
  const [loadingInit, setLoadingInit] = useState<boolean>(true);
  const [gradeFilter, setGradeFilter] = useState<string>('전체');
  const [studentSearch, setStudentSearch] = useState<string>('');
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(initialStudentId || null);

  // ── 2. 2원화 메인 탭 (교재관리 | 학습지관리) ──
  const [activeWorkspaceTab, setActiveWorkspaceTab] = useState<'textbooks' | 'worksheets'>('textbooks');

  // ── 3. 선택된 학생 1명의 교재 · 통합 원장 · 학습지 현황 (2계층 로컬 캐시) ──
  const [studentBooks, setStudentBooks] = useState<PublishedTextbook[]>([]);
  const [studentAssignments, setStudentAssignments] = useState<TextbookAssignment[]>([]);
  const [ledgerRecords, setLedgerRecords] = useState<Record<string, StudentQuestionStatClient>>({});
  const [studentWorksheets, setStudentWorksheets] = useState<TeacherWorksheetSummary[]>([]);
  const [lastEventAt, setLastEventAt] = useState<string | null>(null);
  const [syncedAt, setSyncedAt] = useState<string | null>(null);
  const [isFromCache, setIsFromCache] = useState<boolean>(false);
  const [syncingStudent, setSyncingStudent] = useState<boolean>(false);
  const syncSeqRef = useRef<number>(0);
  const [serverBookVersionMap, setServerBookVersionMap] = useState<Map<string, string>>(new Map());
  const autoSyncedSignatureRef = useRef<string>('');

  // ── 4. 교재 관리: 목록 -> 클릭 시 상세 구조 ──
  const [selectedBookId, setSelectedBookId] = useState<string | null>(initialBookId || null);
  const [selectedUnitId, setSelectedUnitId] = useState<string | null>(null);
  const [collapsedUnits, setCollapsedUnits] = useState<Set<string>>(new Set());
  const [tierFilter, setTierFilter] = useState<'all' | MasteryTier>('all');
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);

  // ── 5. 클릭형 문제(순수 이미지만)/해설 보기 & 최대화 & 호버 미리보기 상태 ──
  const [viewerMode, setViewerMode] = useState<'closed' | 'problem' | 'solution'>('closed');
  const [viewerContent, setViewerContent] = useState<string | null>(null);
  const [viewerLoading, setViewerLoading] = useState<boolean>(false);
  const [isViewerMaximized, setIsViewerMaximized] = useState<boolean>(false);
  const contentMemCacheRef = useRef<Map<string, string>>(new Map());
  const noProblemImgDriveIdsRef = useRef<Set<string>>(new Set());
  const inflightProblemImgRef = useRef<Map<string, Promise<string | null>>>(new Map());
  const [loadingQuestionDetail, setLoadingQuestionDetail] = useState<boolean>(false);

  const [hoverPreviewEnabled, setHoverPreviewEnabled] = useState<boolean>(false);
  const [hoverPreview, setHoverPreview] = useState<{
    item: PublishedTextbookItem;
    tier?: MasteryTier;
    anchorRect: HoverAnchorRect;
    imgSrc: string | null;
  } | null>(null);
  const [hoverResolving, setHoverResolving] = useState<boolean>(false);
  const [hoverImageLoading, setHoverImageLoading] = useState<boolean>(false);
  const [hoverImageError, setHoverImageError] = useState<boolean>(false);
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverSeqRef = useRef<number>(0);
  const loadedHoverImgUrlsRef = useRef<Set<string>>(new Set());

  const getDirectQuestionImageUrl = (item: PublishedTextbookItem): string | null => {
    if (item.question_image_drive_id) {
      return `/api/drive/library/file?fileId=${encodeURIComponent(
        item.question_image_drive_id
      )}&type=image&raw=true`;
    }
    return contentMemCacheRef.current.get(`${item.drive_id}_problem_img`) || null;
  };

  /**
   * 수파베이스·베르셀 부하 최소화 순으로 문제 이미지 URL 추출:
   * 1) question_image_drive_id / 메모리 캐시
   * 2) CDN·브라우저 캐시된 HTML(GET /api/drive/library/file) → 브라우저 내 파싱
   * 3) 정말 HTML 내에도 없을 때만 /api/test2/extract-questions 폴백 + 음수 캐시
   */
  const resolveProblemImageUrl = async (item: PublishedTextbookItem): Promise<string | null> => {
    const immediate = getDirectQuestionImageUrl(item);
    if (immediate) return immediate;

    if (noProblemImgDriveIdsRef.current.has(item.drive_id)) {
      return null;
    }

    const existingPromise = inflightProblemImgRef.current.get(item.drive_id);
    if (existingPromise) {
      return existingPromise;
    }

    const promise = (async (): Promise<string | null> => {
      try {
        // 2순위: HTML 메모리 캐시 또는 GET(CDN 1년 + 브라우저 24시간 캐시)에서 HTML 조회 후 클라이언트 파싱
        let html = contentMemCacheRef.current.get(`${item.drive_id}_html`) || '';
        if (!html) {
          const htmlRes = await fetch(
            `/api/drive/library/file?fileId=${encodeURIComponent(item.drive_id)}&type=html`
          );
          if (htmlRes.ok) {
            const htmlData = await htmlRes.json();
            if (htmlData?.success && typeof htmlData.data === 'string' && htmlData.data) {
              html = htmlData.data;
              contentMemCacheRef.current.set(`${item.drive_id}_html`, html);
            }
          }
        }

        if (html) {
          const parsed = parseQuestionFromHtmlClient(html, {
            drive_id: item.drive_id,
            name: item.name,
            question_image_drive_id: item.question_image_drive_id || null,
          });
          if (parsed.imageUrl) {
            contentMemCacheRef.current.set(`${item.drive_id}_problem_img`, parsed.imageUrl);
            return parsed.imageUrl;
          }
        }

        // 3순위: HTML 내 이미지 링크가 없을 때만 DB(.png) 탐색 폴백
        const exRes = await fetch('/api/test2/extract-questions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            files: [
              {
                drive_id: item.drive_id,
                name: item.name,
                question_image_drive_id: item.question_image_drive_id || null,
                folder_name: item.folder_name || null,
                question_number: item.question_number ?? null,
                display_name: item.display_name || null,
              },
            ],
          }),
        });
        if (exRes.ok) {
          const exData = await exRes.json();
          const extractedUrl = exData?.questions?.[0]?.image_url || '';
          if (extractedUrl) {
            contentMemCacheRef.current.set(`${item.drive_id}_problem_img`, extractedUrl);
            return extractedUrl;
          }
          if (exData?.success) {
            noProblemImgDriveIdsRef.current.add(item.drive_id);
          }
        }
        return null;
      } catch (e) {
        console.error('Failed to resolve problem image:', e);
        return null;
      } finally {
        inflightProblemImgRef.current.delete(item.drive_id);
      }
    })();

    inflightProblemImgRef.current.set(item.drive_id, promise);
    return promise;
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const raw = localStorage.getItem(HOVER_PREVIEW_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed?.enabled && typeof parsed?.expiresAt === 'number' && parsed.expiresAt > Date.now()) {
        setHoverPreviewEnabled(true);
      } else {
        localStorage.removeItem(HOVER_PREVIEW_STORAGE_KEY);
      }
    } catch {
      // ignore invalid cache
    }
  }, []);

  const cancelHoverPreview = () => {
    hoverSeqRef.current += 1;
    if (hoverTimerRef.current) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    setHoverResolving(false);
    setHoverPreview(null);
  };

  const toggleHoverPreview = () => {
    setHoverPreviewEnabled((prev) => {
      const next = !prev;
      if (typeof window !== 'undefined') {
        if (next) {
          localStorage.setItem(
            HOVER_PREVIEW_STORAGE_KEY,
            JSON.stringify({ enabled: true, expiresAt: Date.now() + HOVER_PREVIEW_TTL_MS })
          );
        } else {
          localStorage.removeItem(HOVER_PREVIEW_STORAGE_KEY);
        }
      }
      if (!next) {
        cancelHoverPreview();
      }
      return next;
    });
  };

  const startHoverPreview = (
    item: PublishedTextbookItem,
    targetEl: HTMLElement,
    tier?: MasteryTier
  ) => {
    if (!hoverPreviewEnabled) return;
    if (typeof window !== 'undefined' && window.matchMedia && !window.matchMedia('(hover: hover)').matches) {
      return;
    }
    const rect = targetEl.getBoundingClientRect();
    const anchorRect: HoverAnchorRect = {
      top: rect.top,
      bottom: rect.bottom,
      left: rect.left,
      right: rect.right,
      width: rect.width,
      height: rect.height,
    };

    const mySeq = ++hoverSeqRef.current;
    if (hoverTimerRef.current) {
      clearTimeout(hoverTimerRef.current);
    }
    hoverTimerRef.current = setTimeout(() => {
      hoverTimerRef.current = null;
      if (hoverSeqRef.current !== mySeq) return;

      const immediateUrl = getDirectQuestionImageUrl(item);
      if (immediateUrl) {
        setHoverResolving(false);
        setHoverImageError(false);
        setHoverImageLoading(!loadedHoverImgUrlsRef.current.has(immediateUrl));
        setHoverPreview({ item, tier, anchorRect, imgSrc: immediateUrl });
        return;
      }

      if (noProblemImgDriveIdsRef.current.has(item.drive_id)) {
        setHoverResolving(false);
        setHoverImageError(false);
        setHoverImageLoading(false);
        setHoverPreview({ item, tier, anchorRect, imgSrc: null });
        return;
      }

      setHoverResolving(true);
      setHoverImageError(false);
      setHoverImageLoading(false);
      setHoverPreview({ item, tier, anchorRect, imgSrc: null });

      void resolveProblemImageUrl(item).then((resolvedUrl) => {
        if (hoverSeqRef.current !== mySeq) return;
        setHoverResolving(false);
        if (resolvedUrl) {
          setHoverImageLoading(!loadedHoverImgUrlsRef.current.has(resolvedUrl));
          setHoverPreview((prev) =>
            prev && prev.item.drive_id === item.drive_id
              ? { ...prev, imgSrc: resolvedUrl }
              : prev
          );
        }
      });
    }, HOVER_PREVIEW_DELAY_MS);
  };

  useEffect(() => {
    if (!hoverPreview) return;
    const handleDismiss = () => cancelHoverPreview();
    window.addEventListener('scroll', handleDismiss, true);
    window.addEventListener('resize', handleDismiss);
    return () => {
      window.removeEventListener('scroll', handleDismiss, true);
      window.removeEventListener('resize', handleDismiss);
    };
  }, [hoverPreview]);

  useEffect(() => {
    return () => {
      if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
    };
  }, []);

  // ── 6. 맞춤 학습지 장바구니 & 보물회수 / 할부 / 필터칩 / 출력 상태 ──
  const [worksheetCart, setWorksheetCart] = useState<PublishedTextbookItem[]>([]);
  const [worksheetTitle, setWorksheetTitle] = useState<string>('');
  const [isWorksheetTitleEdited, setIsWorksheetTitleEdited] = useState<boolean>(false);
  const [worksheetChipIds, setWorksheetChipIds] = useState<string[]>([]);
  const treasureState = useTreasureConfigState({ defaultEnabled: false, defaultRounds: 3 });
  const {
    treasureEnabled,
    setTreasureEnabled,
    treasureRounds,
    treasureTemplates,
    selectedTemplateId,
    applyTreasureTemplate,
    installmentEnabled,
    setInstallmentEnabled,
  } = treasureState;
  const [worksheetDurationMode, setWorksheetDurationMode] = useState<'custom' | 'unlimited'>('custom');
  const [worksheetBaseMin, setWorksheetBaseMin] = useState<number>(20);
  const [showTreasureConfigModal, setShowTreasureConfigModal] = useState<boolean>(false);

  const effectiveWorksheetDurationMin =
    treasureEnabled && worksheetDurationMode === 'custom' ? Math.max(1, worksheetBaseMin) : 0;

  const worksheetInstallmentPreview = useMemo(
    () => treasureState.computeInstallmentPreview(worksheetCart.length, effectiveWorksheetDurationMin),
    [treasureState, worksheetCart.length, effectiveWorksheetDurationMin]
  );

  const [buildingWorksheet, setBuildingWorksheet] = useState<boolean>(false);
  const [printModalExam, setPrintModalExam] = useState<ExamPaper | null>(null);

  // 외부 숏컷 변경 시 즉시 반영
  useEffect(() => {
    if (initialStudentId) setSelectedStudentId(initialStudentId);
    if (initialBookId) {
      setSelectedBookId(initialBookId);
      setActiveWorkspaceTab('textbooks');
    }
  }, [initialStudentId, initialBookId]);

  // ── 초기화: 학생 명단 + 배정 인덱스 + 필터칩 목록 (초경량 ~8KB) ──
  useEffect(() => {
    let cancelled = false;
    setLoadingInit(true);
    Promise.all([
      fetch('/api/textbook/publish?mode=teacher_analytics_init').then((r) => r.json()),
      fetch('/api/test2/filter-chips', { cache: 'no-store' })
        .then((r) => r.json())
        .catch(() => null),
    ])
      .then(([data, chipData]) => {
        if (cancelled) return;
        if (data?.success) {
          const stuList: SimpleStudentOption[] = data.students || [];
          const assigns: TextbookAssignment[] = data.assignments || [];
          const versionsArr: Array<{ id: string; updated_at: string }> = data.bookVersions || [];
          const verMap = new Map<string, string>();
          for (const v of versionsArr) {
            if (v?.id && v?.updated_at) verMap.set(v.id, v.updated_at);
          }
          setServerBookVersionMap(verMap);
          setStudents(stuList);
          setAllAssignments(assigns);

          if (!initialStudentId) {
            const firstAssignedStuId = assigns[0]?.student_id || stuList[0]?.id || null;
            setSelectedStudentId((prev) => prev || firstAssignedStuId);
          }
        }
        if (chipData?.success && Array.isArray(chipData.chips)) {
          setFilterChips(chipData.chips);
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

  // 🔧 학년 필터/검색 변경 시 selectedStudentId와 <select> 표시 불일치 방지
  useEffect(() => {
    if (loadingInit) return;
    if (filteredStudents.length === 0) {
      if (selectedStudentId !== null) setSelectedStudentId(null);
      return;
    }
    const stillVisible = filteredStudents.some((s) => s.id === selectedStudentId);
    if (!stillVisible) {
      setSelectedStudentId(filteredStudents[0].id);
    }
  }, [filteredStudents, selectedStudentId, loadingInit]);

  // ── 선택된 학생 1명만 증분 최신화 + 공용 교재 캐시 활용 ──
  const syncStudentFromServer = async (
    studentId: string,
    sinceIso?: string | null,
    options?: { keepSelectedBook?: boolean }
  ) => {
    const mySeq = ++syncSeqRef.current;
    setSyncingStudent(true);
    try {
      const [cachedBookVersions, prevStudentCache] = await Promise.all([
        getAllCachedBookVersions(),
        getCachedStudentAnalytics(studentId),
      ]);

      const qs = new URLSearchParams({
        mode: 'teacher_analytics',
        studentId,
      });
      if (sinceIso) qs.set('since', sinceIso);
      if (cachedBookVersions.length > 0) {
        qs.set(
          'cachedBooks',
          cachedBookVersions.map((b) => `${b.id}:${b.updated_at}`).join(',')
        );
      }

      const res = await fetch(`/api/textbook/publish?${qs.toString()}`);
      const data = await res.json();
      if (mySeq !== syncSeqRef.current) return;

      if (!data?.success) {
        alert(data?.error || '학생 데이터를 불러오지 못했습니다.');
        return;
      }

      const fetchedBooks: PublishedTextbook[] = data.textbooks || [];
      const bookRefs: Array<{ id: string; updated_at: string }> = data.bookRefs || [];
      if (fetchedBooks.length > 0) {
        await setCachedTextbooks(fetchedBooks);
      }

      // 공용 교재 캐시에서 전체 교재 목록 복원
      const cachedBookMap = await getCachedTextbooksByIds(bookRefs.map((r) => r.id));
      fetchedBooks.forEach((b) => cachedBookMap.set(b.id, b));
      const resolvedBooks = bookRefs
        .map((r) => cachedBookMap.get(r.id))
        .filter((b): b is PublishedTextbook => Boolean(b));

      const assigns: TextbookAssignment[] = data.assignments || [];
      const worksheets: TeacherWorksheetSummary[] = data.worksheets || [];
      const ledger = data.ledger || {};
      const nowSynced = data.syncedAt || new Date().toISOString();

      let nextRecords: Record<string, StudentQuestionStatClient> =
        prevStudentCache?.records || {};
      if (ledger.upToDate) {
        nextRecords = prevStudentCache?.records || {};
      } else if (ledger.delta && ledger.records) {
        // 증분 병합: 바뀐 문항만 기존 로컬 캐시에 덮어쓰기 (기존 로드된 recent_events 보존)
        const merged: Record<string, StudentQuestionStatClient> = {
          ...(prevStudentCache?.records || {}),
        };
        for (const [k, incoming] of Object.entries<any>(ledger.records)) {
          const prevRec = merged[k];
          merged[k] = {
            ...incoming,
            recent_events:
              incoming.recent_events_loaded && Array.isArray(incoming.recent_events)
                ? incoming.recent_events
                : prevRec?.recent_events || [],
            recent_events_loaded: false,
          };
        }
        nextRecords = merged;
      } else if (ledger.records) {
        nextRecords = ledger.records;
      }

      const entry: CachedStudentAnalyticsEntry = {
        studentId,
        bookRefs,
        assignments: assigns,
        records: nextRecords,
        worksheets,
        lastEventAt: ledger.lastEventAt || sinceIso || null,
        syncedAt: nowSynced,
      };
      await setCachedStudentAnalytics(entry);
      if (mySeq !== syncSeqRef.current) return;

      setStudentBooks(resolvedBooks);
      setStudentAssignments(assigns);
      setLedgerRecords(nextRecords);
      setStudentWorksheets(worksheets);
      setLastEventAt(entry.lastEventAt);
      setSyncedAt(nowSynced);
      setIsFromCache(false);

      // 선택된 학생의 배정 수 최신화 반영
      setAllAssignments((prev) => [
        ...prev.filter((a) => a.student_id !== studentId),
        ...assigns,
      ]);

      if (options?.keepSelectedBook) {
        if (selectedBookId && !resolvedBooks.some((b) => b.id === selectedBookId)) {
          setSelectedBookId(null);
        }
      } else if (initialBookId && resolvedBooks.some((b) => b.id === initialBookId)) {
        setSelectedBookId(initialBookId);
      } else {
        setSelectedBookId(null); // 교재 관리 진입 시 배정 교재 목록 먼저 표시
      }
    } catch (e) {
      console.error('Sync student analytics error:', e);
      if (mySeq === syncSeqRef.current) {
        alert('동기화 중 네트워크 오류가 발생했습니다.');
      }
    } finally {
      if (mySeq === syncSeqRef.current) {
        setSyncingStudent(false);
      }
    }
  };

  // ── 학생 변경 시: 로컬 Memory/IndexedDB 캐시 0ms 우선 표시 -> 미캐시 시에만 해당 1명 조회 ──
  useEffect(() => {
    if (!selectedStudentId) {
      setStudentBooks([]);
      setStudentAssignments([]);
      setLedgerRecords({});
      setStudentWorksheets([]);
      setSelectedBookId(null);
      return;
    }

    let cancelled = false;
    const mySeq = ++syncSeqRef.current;

    setWorksheetCart([]);
    setIsWorksheetTitleEdited(false);
    setViewerMode('closed');
    setViewerContent(null);
    setSelectedItemId(null);
    setSelectedBookId(initialBookId || null);

    (async () => {
      const cached = await getCachedStudentAnalytics(selectedStudentId);
      if (cancelled || mySeq !== syncSeqRef.current) return;

      if (cached) {
        const bookIds = (cached.bookRefs || []).map((r) => r.id);
        const bookMap = await getCachedTextbooksByIds(bookIds);
        if (cancelled || mySeq !== syncSeqRef.current) return;

        const allBooksPresent = bookIds.every((id) => bookMap.has(id));
        if (allBooksPresent) {
          const restoredBooks = bookIds
            .map((id) => bookMap.get(id))
            .filter((b): b is PublishedTextbook => Boolean(b));

          setStudentBooks(restoredBooks);
          setStudentAssignments(cached.assignments || []);
          setLedgerRecords(cached.records || {});
          setStudentWorksheets(cached.worksheets || []);
          setLastEventAt(cached.lastEventAt);
          setSyncedAt(cached.syncedAt);
          setIsFromCache(true);

          if (initialBookId && restoredBooks.some((b) => b.id === initialBookId)) {
            setSelectedBookId(initialBookId);
          } else {
            setSelectedBookId(null);
          }

          // 브라우저 교재 캐시(다른 탭에서 업서트) 또는 서버 버전/배정이 달라진 경우 백그라운드 자동 최신화
          const hasLocallyNewerBook = (cached.bookRefs || []).some((ref) => {
            const localBook = bookMap.get(ref.id);
            return Boolean(localBook?.updated_at && localBook.updated_at !== ref.updated_at);
          });
          const hasServerStaleBook = (cached.bookRefs || []).some((ref) => {
            const sv = serverBookVersionMap.get(ref.id);
            return Boolean(sv && sv !== ref.updated_at);
          });
          const serverAssignIds = !loadingInit
            ? allAssignments
                .filter((a) => a.student_id === selectedStudentId)
                .map((a) => a.published_textbook_id)
                .sort()
                .join(',')
            : null;
          const cachedAssignIds = (cached.assignments || [])
            .map((a) => a.published_textbook_id)
            .sort()
            .join(',');
          const hasAssignDiff =
            serverAssignIds !== null && serverAssignIds !== cachedAssignIds;

          const sig = `${selectedStudentId}|${Array.from(serverBookVersionMap.entries())
            .filter(([id]) => bookIds.includes(id) || serverAssignIds?.includes(id))
            .map(([id, v]) => `${id}:${v}`)
            .sort()
            .join(',')}|${serverAssignIds || ''}`;

          if (
            (hasLocallyNewerBook || hasServerStaleBook || hasAssignDiff) &&
            autoSyncedSignatureRef.current !== sig
          ) {
            autoSyncedSignatureRef.current = sig;
            await syncStudentFromServer(selectedStudentId, cached.lastEventAt, {
              keepSelectedBook: true,
            });
          }
          return;
        }
      }

      // 캐시가 없거나 교재 캐시가 비어 있으면 해당 1명만 서버에서 가져옴
      setStudentBooks([]);
      setStudentAssignments([]);
      setLedgerRecords({});
      setStudentWorksheets([]);
      await syncStudentFromServer(selectedStudentId, null);
    })();

    return () => {
      cancelled = true;
    };
  }, [selectedStudentId, loadingInit, serverBookVersionMap, allAssignments]);

  const currentStudent = useMemo(
    () => students.find((s) => s.id === selectedStudentId) || null,
    [students, selectedStudentId]
  );

  const activeBook = useMemo(
    () => studentBooks.find((b) => b.id === selectedBookId) || null,
    [studentBooks, selectedBookId]
  );

  // 각 교재별 전체 진도 요약 (목록 카드용)
  const bookProgressMap = useMemo(() => {
    const map = new Map<
      string,
      { total: number; solved: number; master: number; weak: number; assignedAt?: string }
    >();
    const assignByBook = new Map<string, string>();
    studentAssignments.forEach((a) => assignByBook.set(a.published_textbook_id, a.assigned_at));

    for (const book of studentBooks) {
      let solved = 0;
      let master = 0;
      let weak = 0;
      const items = book.items || [];
      for (const it of items) {
        const m = classifyItemMastery(it, ledgerRecords[it.drive_id] || null);
        if (m.totalAttempts > 0) solved += 1;
        if (m.tier === 'master') master += 1;
        if (m.tier === 'weak') weak += 1;
      }
      map.set(book.id, {
        total: items.length,
        solved,
        master,
        weak,
        assignedAt: assignByBook.get(book.id),
      });
    }
    return map;
  }, [studentBooks, studentAssignments, ledgerRecords]);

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

  function formatShortKoreanDate(date: Date = new Date()): string {
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const dd = String(date.getDate()).padStart(2, '0');
    return `${mm}/${dd}`;
  }

  function resolveItemBookAndUnit(item: PublishedTextbookItem): { bookName: string; unitPath: string } {
    for (const bk of studentBooks) {
      const path = findUnitPath(bk.units || [], item.unit_id);
      if (path.length > 0) {
        return {
          bookName: (item.source_book_name || bk.title || '').trim(),
          unitPath: path
            .slice(-2)
            .map((u) => u.name.trim())
            .filter(Boolean)
            .join(' > '),
        };
      }
    }
    const fallbackBookName = (item.source_book_name || activeBook?.title || '').trim();
    const fp = (item.folder_path || '').trim();
    if (fp) {
      const segs = fp
        .split('>')
        .map((s) => s.trim())
        .filter(Boolean);
      const unitPath = segs.slice(-2).join(' > ');
      return { bookName: fallbackBookName, unitPath };
    }
    return {
      bookName: fallbackBookName,
      unitPath: (item.source_unit_name || item.folder_name || '').trim(),
    };
  }

  function buildDefaultWorksheetTitle(options?: {
    bookTitle?: string | null;
    unitName?: string | null;
    cartItems?: PublishedTextbookItem[];
  }): string {
    const stuPart = currentStudent?.name ? `[${currentStudent.name}] ` : '';
    const datePart = `(${formatShortKoreanDate()})`;
    const cartItems = options?.cartItems || [];

    if (cartItems.length > 0) {
      const resolved = cartItems.map((it) => resolveItemBookAndUnit(it));
      const bookNames = Array.from(new Set(resolved.map((r) => r.bookName).filter(Boolean)));
      const unitLabels = Array.from(
        new Set(
          resolved
            .map((r) => {
              const parts = r.unitPath.split('>').map((s) => s.trim()).filter(Boolean);
              return parts[parts.length - 1] || r.unitPath;
            })
            .filter(Boolean)
        )
      );

      const bookLabel =
        bookNames.length === 0
          ? ''
          : bookNames.length === 1
          ? bookNames[0]
          : `${bookNames[0]} 외 ${bookNames.length - 1}권`;

      const unitLabel =
        unitLabels.length === 0
          ? '맞춤'
          : unitLabels.length === 1
          ? unitLabels[0]
          : `${unitLabels[0]} 외 ${unitLabels.length - 1}개 단원`;

      const scope = bookLabel ? `${bookLabel} · ${unitLabel}` : unitLabel;
      return `${stuPart}${scope} 보충 학습지 ${datePart}`.trim();
    }

    const bookLabel = (options?.bookTitle || activeBook?.title || '').trim();
    const unitLabel = (options?.unitName || '').trim() || '맞춤';
    const scope = bookLabel ? `${bookLabel} · ${unitLabel}` : unitLabel;
    return `${stuPart}${scope} 보충 학습지 ${datePart}`.trim();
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
    setIsWorksheetTitleEdited(false);
    if (currentStudent && firstUnit) {
      setWorksheetTitle(
        buildDefaultWorksheetTitle({
          bookTitle: activeBook.title,
          unitName: firstUnit.name,
        })
      );
    }
  }, [activeBook?.id]);

  // 장바구니 문항이 추가/변경되고 사용자가 제목을 직접 수정하지 않았다면 교재명+단원+날짜 자동 반영
  useEffect(() => {
    if (isWorksheetTitleEdited || worksheetCart.length === 0) return;
    setWorksheetTitle(buildDefaultWorksheetTitle({ cartItems: worksheetCart }));
  }, [worksheetCart, isWorksheetTitleEdited, currentStudent?.name, activeBook?.title]);

  // 현재 단원 문항 + 통합 원장 기반 5색 등급 산출
  const activeUnitMasteryList = useMemo<ComputedItemMastery[]>(() => {
    if (!activeBook || !selectedUnitId) return [];
    return (activeBook.items || [])
      .filter((i) => i.unit_id === selectedUnitId)
      .sort((a, b) => (a.order_index || 0) - (b.order_index || 0))
      .map((item) => classifyItemMastery(item, ledgerRecords[item.drive_id] || null));
  }, [activeBook, selectedUnitId, ledgerRecords]);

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

  useEffect(() => {
    setSelectedItemId(activeUnitMasteryList[0]?.item.id || null);
    setViewerMode('closed');
    setViewerContent(null);
  }, [selectedUnitId]);

  useEffect(() => {
    cancelHoverPreview();
  }, [activeWorkspaceTab, selectedStudentId, selectedBookId, selectedUnitId]);

  // ── 클릭한 문항의 상세 이력(recent_events)만 1건(~1KB) 지연 로드 ──
  useEffect(() => {
    if (!selectedStudentId || !selectedEntry) return;
    if (selectedEntry.totalAttempts === 0) return;
    if (selectedEntry.stat?.recent_events_loaded) return;
    if (selectedEntry.stat?.recent_events && selectedEntry.stat.recent_events.length > 0) return;

    const driveId = selectedEntry.item.drive_id;
    let cancelled = false;
    setLoadingQuestionDetail(true);

    const qs = new URLSearchParams({
      mode: 'teacher_question_detail',
      studentId: selectedStudentId,
      driveId,
    });
    fetch(`/api/textbook/publish?${qs.toString()}`)
      .then((r) => r.json())
      .then((data) => {
        if (cancelled || !data?.success || !data.detail) return;
        setLedgerRecords((prev) => ({
          ...prev,
          [driveId]: data.detail,
        }));
        patchCachedStudentQuestionDetail(selectedStudentId, driveId, data.detail);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingQuestionDetail(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedStudentId, selectedEntry?.item.id]);

  // ── 클릭 시에만 문제(순수 이미지만!)/해설 로드 ──
  const handleOpenViewer = async (mode: 'problem' | 'solution') => {
    if (!selectedEntry) return;
    if (viewerMode === mode) {
      setViewerMode('closed');
      setViewerContent(null);
      return;
    }

    const item = selectedEntry.item;
    setViewerMode(mode);

    if (mode === 'problem') {
      const immediateUrl = getDirectQuestionImageUrl(item);
      if (immediateUrl) {
        setViewerContent(immediateUrl);
        return;
      }

      setViewerLoading(true);
      setViewerContent(null);
      try {
        const resolvedUrl = await resolveProblemImageUrl(item);
        setViewerContent(resolvedUrl);
      } catch (e) {
        console.error('Failed to load problem image:', e);
        setViewerContent(null);
      } finally {
        setViewerLoading(false);
      }
      return;
    }

    // 해설 보기 (HTML iframe)
    const cacheKey = `${item.drive_id}_html`;
    const cached = contentMemCacheRef.current.get(cacheKey);
    if (cached) {
      setViewerContent(cached);
      return;
    }

    setViewerLoading(true);
    setViewerContent(null);
    try {
      const res = await fetch(
        `/api/drive/library/file?fileId=${encodeURIComponent(item.drive_id)}&type=html`
      );
      const data = await res.json();
      if (data?.success && data.data) {
        contentMemCacheRef.current.set(cacheKey, data.data);
        setViewerContent(data.data);
      }
    } catch (e) {
      console.error('Failed to load solution:', e);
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

  async function extractCartToExamQuestions(): Promise<ExamQuestion[]> {
    const filesPayload = worksheetCart.map((item) => {
      const origin = resolveItemBookAndUnit(item);
      return {
        drive_id: item.drive_id,
        name: item.name,
        question_image_drive_id: item.question_image_drive_id || null,
        folder_name: item.folder_name || null,
        book_name: origin.bookName || null,
        unit_path: origin.unitPath || null,
        question_number: item.question_number ?? null,
        display_name: item.display_name || null,
      };
    });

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
      book_name: q.book_name || null,
      unit_path: q.unit_path || null,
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
    return treasureState.buildTreasureConfigPayload(
      questions.map((q) => q.id),
      effectiveWorksheetDurationMin,
      { allowTwinRecall: false }
    );
  }

  const handlePrintWorksheet = async () => {
    if (worksheetCart.length === 0) {
      alert('학습지에 담을 문항을 1개 이상 선택해주세요.');
      return;
    }
    const title =
      worksheetTitle.trim() || buildDefaultWorksheetTitle({ cartItems: worksheetCart });

    setBuildingWorksheet(true);
    try {
      const questions = await extractCartToExamQuestions();
      const tCfg = buildTreasureConfigForWorksheet(questions);
      const tempPaper: ExamPaper = {
        id: `ws_print_${Date.now()}`,
        title,
        grade: currentStudent?.grade || '공통',
        duration_min: effectiveWorksheetDurationMin,
        questions,
        assigned_student_ids: selectedStudentId ? [selectedStudentId] : [],
        is_treasure_hunt: treasureEnabled,
        paper_category: 'worksheet',
        treasure_config: tCfg,
        filter_chip_ids: worksheetChipIds,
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

  const handlePublishWorksheetToStudent = async () => {
    if (!canEdit || !selectedStudentId || worksheetCart.length === 0) {
      alert('대상 학생과 1개 이상의 문항을 선택해주세요.');
      return;
    }
    const rawTitle =
      worksheetTitle.trim() || buildDefaultWorksheetTitle({ cartItems: worksheetCart });
    const strippedForBase = rawTitle.replace(/^\[학습지\]\s*/g, '').trim();
    const cleanBase = parseExamRoundAndBaseTitle(strippedForBase).cleanBaseTitle.trim();
    const finalTitle = treasureEnabled
      ? rawTitle.includes('보물')
        ? rawTitle.startsWith('[학습지]')
          ? rawTitle
          : `[학습지] ${rawTitle}`
        : `[학습지] [보물회수 1회차] ${cleanBase || '맞춤 보충 학습지'}`
      : rawTitle.startsWith('[학습지]')
      ? rawTitle
      : `[학습지] ${rawTitle}`;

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
          duration_min: effectiveWorksheetDurationMin,
          questions,
          assigned_student_ids: [selectedStudentId],
          target_student_id: selectedStudentId,
          target_student_name: currentStudent?.name || undefined,
          is_treasure_hunt: treasureEnabled,
          is_wrong_review: treasureEnabled,
          wrong_round: treasureEnabled ? 1 : undefined,
          base_exam_title: cleanBase || undefined,
          paper_category: 'worksheet',
          treasure_config: tCfg,
          filter_chip_ids: worksheetChipIds,
        }),
      });
      const data = await res.json();
      if (data?.success) {
        setWorksheetCart([]);
        setIsWorksheetTitleEdited(false);
        treasureState.resetInstallmentPerExamOverrides(0, 20);
        await syncStudentFromServer(selectedStudentId, lastEventAt, { keepSelectedBook: true });
        const totalRoundsDisplay = tCfg?.total_rounds || treasureRounds;
        const installmentDesc = tCfg?.installment?.enabled
          ? `🧩 할부 ${tCfg.installment.sets.length}세트 · 총 ${totalRoundsDisplay}바퀴`
          : `${totalRoundsDisplay}회차`;
        alert(
          `✅ ${currentStudent?.name} 학생의 [학습지] 메뉴에 ${
            treasureEnabled ? `💎 보물회수(${installmentDesc}) ` : ''
          }학습지가 배정되었습니다!\n([📄 학습지 관리] 탭에서도 즉시 확인할 수 있습니다.)`
        );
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
                  if (currentStudent && !isWorksheetTitleEdited && worksheetCart.length === 0) {
                    setWorksheetTitle(
                      buildDefaultWorksheetTitle({
                        bookTitle: activeBook?.title,
                        unitName: u.name,
                      })
                    );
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

  const renderProblemImage = (src: string, alt: string, maxClass: string) => (
    <img
      src={src}
      alt={alt}
      className={maxClass}
      onError={(e) => {
        const fb = getDriveProxyFallbackUrl(src);
        if (fb && e.currentTarget.getAttribute('data-fb') !== '1') {
          e.currentTarget.setAttribute('data-fb', '1');
          e.currentTarget.src = fb;
        }
      }}
    />
  );

  return (
    <div className="p-6 md:p-8 max-w-[1680px] mx-auto space-y-5 animate-in fade-in duration-300">
      {/* ── 1. 상단 고정 바: 학생 선택 + 1명 전용 캐시/최신화 ── */}
      <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-xs space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-600 to-purple-600 text-white flex items-center justify-center shadow-md shadow-indigo-200">
                <BarChart3 size={20} />
              </div>
              <h1 className="text-xl md:text-2xl font-black text-slate-800 tracking-tight">
                학생별 교재 및 학습지
              </h1>
              <span className="text-[11px] font-black bg-indigo-50 text-indigo-700 border border-indigo-200 px-2.5 py-0.5 rounded-full">
                교재 관리 · 학습지 배포/제출/점수 · 오답 보물회수
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              학생을 선택하면 교재 분석과 온라인 학습지 현황을 로컬 캐시 기반으로 즉시 확인하고, 필요한 학생 1명만 증분 최신화합니다.
            </p>
          </div>

          {/* 선택 학생 1명 로컬 캐시 상태 + 차등 최신화 버튼 */}
          <div className="flex items-center gap-2 flex-wrap">
            {syncedAt && currentStudent && (
              <span
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border flex items-center gap-1.5 ${
                  isFromCache
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    : 'bg-indigo-50 border-indigo-200 text-indigo-700'
                }`}
              >
                <HardDrive size={13} />
                <span>
                  [{currentStudent.name}] {isFromCache ? '로컬 캐시 로드됨' : '방금 동기화됨'} (
                  {formatShortTime(syncedAt)})
                </span>
              </span>
            )}

            <button
              type="button"
              onClick={() => {
                if (selectedStudentId) {
                  void syncStudentFromServer(selectedStudentId, lastEventAt, {
                    keepSelectedBook: true,
                  });
                }
              }}
              disabled={!selectedStudentId || syncingStudent}
              className="px-4 py-2 bg-slate-900 hover:bg-indigo-600 disabled:opacity-40 text-white rounded-xl text-xs font-black flex items-center gap-1.5 transition-colors cursor-pointer"
              title="선택된 이 학생 1명의 변경분만 DB에서 동기화"
            >
              <RefreshCw size={13} className={syncingStudent ? 'animate-spin' : ''} />
              <span>{syncingStudent ? '동기화 중...' : '이 학생 최신화'}</span>
            </button>
          </div>
        </div>

        {/* 학년 필터 + 학생 검색 + 학생 드롭다운 (심플 단일 행) */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-slate-100">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
              {GRADES.map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setGradeFilter(g)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-black cursor-pointer transition-colors ${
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
              onChange={(e) => setSelectedStudentId(e.target.value || null)}
              disabled={loadingInit || filteredStudents.length === 0}
              className="px-3 py-1.5 bg-white border-2 border-indigo-200 rounded-xl text-xs font-black text-slate-800 focus:outline-none focus:border-indigo-600 cursor-pointer min-w-[200px]"
            >
              {filteredStudents.length === 0 ? (
                <option value="">해당 학년 학생 없음</option>
              ) : (
                filteredStudents.map((stu) => {
                  const cnt = allAssignments.filter((a) => a.student_id === stu.id).length;
                  return (
                    <option key={stu.id} value={stu.id}>
                      {stu.name} ({stu.grade}){cnt > 0 ? ` · 교재 ${cnt}권` : ''}
                    </option>
                  );
                })
              )}
            </select>
          </div>

          {/* 2원화 메인 탭 전환: 교재 관리 | 학습지 관리 */}
          <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-2xl self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setActiveWorkspaceTab('textbooks')}
              className={`px-4 py-2 rounded-xl text-xs font-black flex items-center gap-1.5 transition-all cursor-pointer ${
                activeWorkspaceTab === 'textbooks'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <BookOpen size={14} />
              <span>교재 관리</span>
              <span
                className={`px-1.5 py-0.2 rounded-md text-[10px] ${
                  activeWorkspaceTab === 'textbooks'
                    ? 'bg-white/20 text-white'
                    : 'bg-slate-200 text-slate-700'
                }`}
              >
                {studentBooks.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setActiveWorkspaceTab('worksheets')}
              className={`px-4 py-2 rounded-xl text-xs font-black flex items-center gap-1.5 transition-all cursor-pointer ${
                activeWorkspaceTab === 'worksheets'
                  ? 'bg-purple-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileText size={14} />
              <span>학습지 관리</span>
              <span
                className={`px-1.5 py-0.2 rounded-md text-[10px] ${
                  activeWorkspaceTab === 'worksheets'
                    ? 'bg-white/20 text-white'
                    : 'bg-slate-200 text-slate-700'
                }`}
              >
                {studentWorksheets.length}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* ── 2. 탭 2: 학습지 관리 ── */}
      {activeWorkspaceTab === 'worksheets' ? (
        <WorksheetManagementTab
          canEdit={canEdit}
          student={currentStudent}
          worksheets={studentWorksheets}
          filterChips={filterChips}
          loading={syncingStudent && studentWorksheets.length === 0}
          onOpenPrintModal={(exam) => setPrintModalExam(exam)}
          onRefreshStudent={async () => {
            if (selectedStudentId) {
              await syncStudentFromServer(selectedStudentId, lastEventAt, {
                keepSelectedBook: true,
              });
            }
          }}
        />
      ) : (
        /* ── 3. 탭 1: 교재 관리 (배정 교재 목록 -> 클릭 시 상세 구조) ── */
        <>
          {syncingStudent && studentBooks.length === 0 ? (
            <div className="bg-white rounded-3xl border border-slate-200 p-16 flex items-center justify-center gap-2.5 text-xs font-bold text-slate-500">
              <Loader2 size={18} className="animate-spin text-indigo-600" />
              <span>{currentStudent?.name || '학생'}의 배정 교재 및 분석 데이터를 불러오는 중...</span>
            </div>
          ) : !activeBook ? (
            /* 1단계: 배정받은 교재 리스트 (카드) */
            studentBooks.length === 0 ? (
              <div className="bg-white rounded-3xl border border-dashed border-slate-300 p-16 text-center space-y-2">
                <BookOpen size={34} className="mx-auto text-slate-300" />
                <div className="text-sm font-black text-slate-600">
                  {currentStudent
                    ? `${currentStudent.name} 학생에게 배정된 교재가 없습니다.`
                    : '학생을 선택해주세요.'}
                </div>
                <p className="text-xs text-slate-400">
                  [교재 생성 및 배정] 메뉴에서 교재를 배정하면 이곳에 표시됩니다.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between px-1">
                  <h2 className="text-sm font-black text-slate-700">
                    📚 {currentStudent?.name} 학생 배정 교재 목록 ({studentBooks.length}권) — 교재를 클릭하면 상세 분석으로 이동합니다
                  </h2>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                  {studentBooks.map((book) => {
                    const prog = bookProgressMap.get(book.id);
                    const total = prog?.total || book.items?.length || 0;
                    const masterPct = total > 0 ? Math.round(((prog?.master || 0) / total) * 100) : 0;

                    return (
                      <button
                        key={book.id}
                        type="button"
                        onClick={() => setSelectedBookId(book.id)}
                        className="text-left bg-white rounded-3xl border border-slate-200 hover:border-indigo-400 hover:shadow-md p-5 transition-all cursor-pointer group space-y-4"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="space-y-1.5 min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                                {book.grade_tag || '공통'}
                              </span>
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                                {book.publish_mode === 'full'
                                  ? '전체 수록'
                                  : book.publish_mode === 'mixed'
                                  ? '다교재 믹스'
                                  : '선별 편집'}
                              </span>
                            </div>
                            <h3 className="text-base font-black text-slate-800 group-hover:text-indigo-700 truncate">
                              {book.title}
                            </h3>
                          </div>
                          <span className="w-8 h-8 rounded-xl bg-slate-100 group-hover:bg-indigo-600 group-hover:text-white text-slate-500 flex items-center justify-center shrink-0 transition-colors">
                            <ChevronRight size={16} />
                          </span>
                        </div>

                        <div className="grid grid-cols-3 gap-2 text-center bg-slate-50 rounded-2xl p-2.5 border border-slate-100 text-xs">
                          <div>
                            <div className="text-[10px] font-bold text-slate-400">총 문항</div>
                            <div className="font-black text-slate-800">{total}</div>
                          </div>
                          <div>
                            <div className="text-[10px] font-bold text-emerald-600">3회+ 마스터</div>
                            <div className="font-black text-emerald-700">{prog?.master || 0}</div>
                          </div>
                          <div>
                            <div className="text-[10px] font-bold text-rose-600">취약 문항</div>
                            <div className="font-black text-rose-600">{prog?.weak || 0}</div>
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-[11px] font-bold text-slate-500">
                            <span>마스터 달성률 ({masterPct}%)</span>
                            {prog?.assignedAt && (
                              <span className="inline-flex items-center gap-1 text-slate-400">
                                <Calendar size={11} />
                                {formatShortTime(prog.assignedAt)} 배정
                              </span>
                            )}
                          </div>
                          <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-gradient-to-r from-indigo-500 to-emerald-500 rounded-full transition-all"
                              style={{ width: `${masterPct}%` }}
                            />
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )
          ) : (
            /* 2단계: 선택한 교재 상세 구조 */
            <div className="space-y-4">
              {/* 교재 목록 복귀 & 빠른 전환 바 */}
              <div className="bg-white rounded-2xl border border-slate-200 px-4 py-2.5 flex items-center justify-between gap-3 flex-wrap shadow-2xs">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setSelectedBookId(null)}
                    className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-black flex items-center gap-1 cursor-pointer"
                  >
                    <ArrowLeft size={13} />
                    <span>배정 교재 목록 ({studentBooks.length}권)</span>
                  </button>
                  <span className="text-sm font-black text-indigo-700">{activeBook.title}</span>
                  <span className="text-[11px] font-bold text-slate-400">
                    ({activeBook.items?.length || 0}문항)
                  </span>
                </div>

                {studentBooks.length > 1 && (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {studentBooks.map((b) => (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => setSelectedBookId(b.id)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-black cursor-pointer ${
                          activeBook.id === b.id
                            ? 'bg-indigo-600 text-white'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                      >
                        {b.title}
                      </button>
                    ))}
                  </div>
                )}
              </div>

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

                      {/* 5색 필터 칩 + 문제 이미지 호버 미리보기 토글 */}
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <button
                          type="button"
                          onClick={toggleHoverPreview}
                          className={`px-2.5 py-1 rounded-xl text-[11px] font-black cursor-pointer transition-all flex items-center gap-1 border ${
                            hoverPreviewEnabled
                              ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                              : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                          }`}
                          title="ON 시 문항 번호/타일에 마우스를 0.5초 올리면 문제 이미지를 크게 미리보기합니다 (24시간 유지)"
                        >
                          {hoverPreviewEnabled ? <Eye size={12} /> : <EyeOff size={12} />}
                          <span>{hoverPreviewEnabled ? '미리보기 ON (24h)' : '미리보기 OFF'}</span>
                        </button>
                        <span className="h-4 w-px bg-slate-200 mx-0.5 hidden sm:inline-block" />
                        {[
                          { id: 'all' as const, label: `전체 ${unitStatsSummary.total}` },
                          { id: 'weak' as const, label: `🔴 취약 ${unitStatsSummary.counts.weak}` },
                          { id: 'caution' as const, label: `🟡 주의 ${unitStatsSummary.counts.caution}` },
                          {
                            id: 'verifying' as const,
                            label: `🔵 3회 미만 ${unitStatsSummary.counts.verifying}`,
                          },
                          {
                            id: 'unsolved' as const,
                            label: `⬜ 미풀이 ${unitStatsSummary.counts.unsolved}`,
                          },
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
                      <div
                        onScroll={cancelHoverPreview}
                        className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-7 lg:grid-cols-8 gap-2.5 max-h-[340px] overflow-y-auto pr-1 scrollbar-thin"
                      >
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
                              onMouseEnter={(e) =>
                                startHoverPreview(entry.item, e.currentTarget, entry.tier)
                              }
                              onMouseLeave={cancelHoverPreview}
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

                  {/* 하단 2분할: 좌(선택 문항 상세 분석) / 우(맞춤 학습지 제작 & 출력) */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                    {/* ── 하단 좌측: 문항 상세 분석 & 클릭형 문제(이미지)/해설 (7 / 12) ── */}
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
                                  title="창 최대화"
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

                          {/* 통합 풀이 이력 타임라인 */}
                          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3 space-y-1.5">
                            <div className="text-[11px] font-black text-slate-600 flex items-center gap-1.5">
                              <Clock size={12} className="text-indigo-600" />
                              <span>통합 풀이 히스토리 (테스트 DB · 학습지 합산 최근 10건)</span>
                              {loadingQuestionDetail && (
                                <Loader2 size={11} className="animate-spin text-indigo-500" />
                              )}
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
                                    [{ev.source === 'worksheet' ? '학습지' : '테스트'}]{' '}
                                    {formatShortTime(ev.solved_at)} {ev.is_correct ? '○' : '✕'}
                                  </span>
                                ))}
                              </div>
                            ) : (
                              <div className="text-[11px] text-slate-400">
                                {loadingQuestionDetail
                                  ? '풀이 이력을 불러오는 중...'
                                  : '아직 기록된 시험·학습지 풀이 이력이 없습니다.'}
                              </div>
                            )}
                          </div>

                          {/* 클릭 시에만 열리는 문제(순수 이미지만)/해설 영역 */}
                          {viewerMode === 'closed' ? (
                            <div className="text-[11px] text-slate-400 text-center py-4 bg-slate-50/70 border border-dashed border-slate-200 rounded-2xl">
                              문제 이미지 및 해설은 위의 <strong>[문제 보기]</strong> 또는{' '}
                              <strong>[해설 보기]</strong> 버튼을 클릭할 때만 열립니다.
                            </div>
                          ) : (
                            <div className="border border-indigo-200 rounded-2xl overflow-hidden bg-white">
                              <div className="px-3 py-2 bg-indigo-50 border-b border-indigo-100 flex items-center justify-between">
                                <span className="text-xs font-black text-indigo-800">
                                  {viewerMode === 'problem' ? '🖼️ 문제 보기 (순수 문제 이미지)' : '📖 해설 및 풀이'}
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
                                  viewerMode === 'problem' ? (
                                    renderProblemImage(
                                      viewerContent,
                                      selectedEntry.item.name,
                                      'max-w-full max-h-[380px] object-contain'
                                    )
                                  ) : (
                                    <iframe
                                      srcDoc={viewerContent}
                                      title="해설"
                                      className="w-full h-[380px] border-0"
                                    />
                                  )
                                ) : (
                                  <span className="text-xs text-slate-400">
                                    {viewerMode === 'problem'
                                      ? '추출 가능한 문제 이미지(.png)를 찾지 못했습니다.'
                                      : '해설 내용을 불러오지 못했습니다.'}
                                  </span>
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

                    {/* ── 하단 우측: 맞춤 학습지 생성 · 보물회수 · 필터칩 · 출력 (5 / 12) ── */}
                    <div className="lg:col-span-5 bg-white rounded-3xl border-2 border-indigo-200 p-5 shadow-xs space-y-4">
                      <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
                        <h3 className="font-black text-slate-800 text-sm flex items-center gap-1.5">
                          <FileText size={16} className="text-indigo-600" />
                          <span>맞춤 학습지 제작 &amp; 온라인 배포 ({worksheetCart.length}문항)</span>
                        </h3>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={toggleHoverPreview}
                            className={`px-2 py-1 rounded-lg text-[10px] font-black cursor-pointer transition-colors flex items-center gap-1 border ${
                              hoverPreviewEnabled
                                ? 'bg-indigo-600 text-white border-indigo-600'
                                : 'bg-slate-100 text-slate-500 border-slate-200 hover:bg-slate-200'
                            }`}
                            title="장바구니/바둑판 문제 호버 미리보기 토글 (24시간 유지)"
                          >
                            {hoverPreviewEnabled ? <Eye size={11} /> : <EyeOff size={11} />}
                            <span>{hoverPreviewEnabled ? '미리보기 ON' : '미리보기 OFF'}</span>
                          </button>
                          {worksheetCart.length > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                cancelHoverPreview();
                                setWorksheetCart([]);
                                setIsWorksheetTitleEdited(false);
                              }}
                              className="text-[11px] font-bold text-rose-500 hover:underline cursor-pointer"
                            >
                              전체 비우기
                            </button>
                          )}
                        </div>
                      </div>

                      {/* 장바구니 문항 칩 */}
                      <div
                        onScroll={cancelHoverPreview}
                        className="max-h-[110px] overflow-y-auto flex flex-wrap gap-1.5 bg-slate-50 border border-slate-200 rounded-2xl p-2.5"
                      >
                        {worksheetCart.length === 0 ? (
                          <span className="text-[11px] text-slate-400 py-2 px-1">
                            바둑판 각 칸의 <strong>[+]</strong> 버튼이나 좌측 <strong>[등급별 담기]</strong>로 학습지 문항을 담아주세요.
                          </span>
                        ) : (
                          worksheetCart.map((it) => {
                            const stat = ledgerRecords[it.drive_id] || null;
                            const chipTier = classifyItemMastery(it, stat).tier;
                            return (
                              <span
                                key={it.id}
                                onMouseEnter={(e) => startHoverPreview(it, e.currentTarget, chipTier)}
                                onMouseLeave={cancelHoverPreview}
                                className="inline-flex items-center gap-1 bg-white border border-indigo-200 text-indigo-800 text-[11px] font-black px-2 py-1 rounded-lg shadow-2xs cursor-default hover:border-indigo-400"
                              >
                                <span>
                                  {it.question_number ? `${it.question_number}번` : it.name}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    cancelHoverPreview();
                                    toggleCartItem(it);
                                  }}
                                  className="text-slate-400 hover:text-rose-500 cursor-pointer"
                                >
                                  ✕
                                </button>
                              </span>
                            );
                          })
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
                          onChange={(e) => {
                            const val = e.target.value;
                            setWorksheetTitle(val);
                            setIsWorksheetTitleEdited(val.trim().length > 0);
                          }}
                          placeholder="예: [김민준] [공수1] rpm · 유형 익히기 보충 학습지 (12/18)"
                          className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-black text-slate-800 focus:outline-none focus:bg-white focus:border-indigo-600"
                        />
                      </div>

                      {/* 기존 필터칩 사전 지정 (선택사항) */}
                      {filterChips.length > 0 && (
                        <div className="space-y-1.5">
                          <label className="text-[11px] font-black text-slate-600 flex items-center gap-1">
                            <Tag size={11} className="text-indigo-500" />
                            <span>분류 필터칩 지정 (선택)</span>
                          </label>
                          <div className="flex flex-wrap gap-1.5 p-2 bg-slate-50 border border-slate-200 rounded-2xl">
                            {filterChips.map((chip) => {
                              const active = worksheetChipIds.includes(chip.id);
                              return (
                                <FilterChipBadge
                                  key={chip.id}
                                  chip={chip}
                                  size="xs"
                                  isActive={active}
                                  onClick={() =>
                                    setWorksheetChipIds((prev) =>
                                      prev.includes(chip.id)
                                        ? prev.filter((id) => id !== chip.id)
                                        : [...prev, chip.id]
                                    )
                                  }
                                />
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* 💎 학습지 보물회수 · 할부·기억소환 요약 및 상세 설정 */}
                      <div className="rounded-2xl border border-amber-300 bg-gradient-to-br from-amber-50/80 via-yellow-50/40 to-amber-100/40 p-3 space-y-2.5">
                        <label className="flex items-center justify-between cursor-pointer select-none">
                          <span className="text-xs font-black text-amber-950 flex items-center gap-1.5">
                            <Gem size={14} className="text-amber-600" />
                            <span>💎 학습지 보물회수 · 할부 적용</span>
                          </span>
                          <input
                            type="checkbox"
                            checked={treasureEnabled}
                            onChange={(e) => setTreasureEnabled(e.target.checked)}
                            className="w-4 h-4 accent-amber-600 cursor-pointer"
                          />
                        </label>

                        {treasureEnabled && (
                          <div className="space-y-2 pt-2 border-t border-amber-200/70 text-[11px]">
                            <select
                              value={selectedTemplateId}
                              onChange={(e) => {
                                const found = treasureTemplates.find(
                                  (t) => t.id === e.target.value
                                );
                                if (found) applyTreasureTemplate(found);
                              }}
                              className="w-full px-2.5 py-1.5 rounded-xl border border-amber-200 bg-white text-[11px] font-bold text-slate-800 focus:outline-none focus:border-amber-500"
                            >
                              {treasureTemplates.map((tpl) => (
                                <option key={tpl.id} value={tpl.id}>
                                  {tpl.name}
                                </option>
                              ))}
                            </select>

                            <div className="grid grid-cols-2 gap-1.5">
                              <button
                                type="button"
                                onClick={() => setInstallmentEnabled(false)}
                                className={`px-2 py-1.5 rounded-xl border text-[11px] font-black cursor-pointer ${
                                  !installmentEnabled
                                    ? 'bg-white border-amber-500 text-amber-950 shadow-2xs'
                                    : 'bg-white/60 border-amber-200 text-slate-600'
                                }`}
                              >
                                📦 일괄 ({treasureRounds}회차)
                              </button>
                              <button
                                type="button"
                                onClick={() => setInstallmentEnabled(true)}
                                className={`px-2 py-1.5 rounded-xl border text-[11px] font-black cursor-pointer ${
                                  installmentEnabled
                                    ? 'bg-white border-amber-500 text-amber-950 shadow-2xs'
                                    : 'bg-white/60 border-amber-200 text-slate-600'
                                }`}
                              >
                                🧩 할부·기억소환 ({treasureState.installmentChunkSize}문항)
                              </button>
                            </div>

                            <div className="flex items-center justify-between gap-2 bg-white/90 rounded-xl border border-amber-200 px-2.5 py-1.5">
                              <span className="font-bold text-slate-700 truncate">
                                {installmentEnabled
                                  ? worksheetCart.length > 0
                                    ? `🧩 ${worksheetInstallmentPreview.sets.length}세트 · 총 ${worksheetInstallmentPreview.totalCourseRounds}바퀴`
                                    : `🧩 세트당 ${treasureState.installmentDefaultRounds}바퀴 · 기억소환 ON`
                                  : `🔁 ${treasureRounds}회차 · ${
                                      worksheetDurationMode === 'unlimited'
                                        ? '자율'
                                        : `${worksheetBaseMin}분 시작`
                                    }`}
                              </span>
                              <button
                                type="button"
                                onClick={() => setShowTreasureConfigModal(true)}
                                className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-white font-black text-[10.5px] flex items-center gap-1 shrink-0 cursor-pointer"
                              >
                                <SlidersHorizontal size={11} />
                                <span>상세 설정</span>
                              </button>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* 실행 버튼 2종: 인쇄/PDF 출력 + 학생 '학습지' 온라인 배정 */}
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
                            disabled={
                              buildingWorksheet || worksheetCart.length === 0 || !selectedStudentId
                            }
                            className="w-full py-2.5 bg-white hover:bg-indigo-50 border-2 border-indigo-200 text-indigo-700 disabled:opacity-40 rounded-2xl text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
                          >
                            <Send size={14} />
                            <span>
                              {treasureEnabled
                                ? installmentEnabled && worksheetCart.length > 0
                                  ? `학생 '학습지'로 할부 보물회수(${worksheetInstallmentPreview.sets.length}세트·${worksheetInstallmentPreview.totalCourseRounds}바퀴) 배정`
                                  : `학생 '학습지'로 보물회수(${treasureRounds}회) 온라인 배정`
                                : "학생 '학습지' 메뉴로 온라인 배정"}
                            </span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </>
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
                  — {viewerMode === 'problem' ? '문제 크게 보기 (순수 문제 이미지)' : '해설 최대화 보기'}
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
                viewerMode === 'problem' ? (
                  renderProblemImage(
                    viewerContent,
                    selectedEntry.item.name,
                    'max-w-full max-h-full object-contain'
                  )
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

      {/* ── 학습지 보물회수 · 할부 상세 설정 모달 ── */}
      {showTreasureConfigModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl w-full max-w-4xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5">
                <Gem size={18} className="text-amber-400" />
                <div>
                  <h3 className="font-black text-sm">학습지 보물회수 · 할부·기억소환 상세 설정</h3>
                  <p className="text-[11px] text-slate-300">
                    현재 장바구니 {worksheetCart.length}문항 기준 (테스트 보물회수와 동일 엔진)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowTreasureConfigModal(false)}
                className="p-1.5 rounded-xl bg-white/10 hover:bg-rose-500 text-white cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <div className="p-5 overflow-y-auto flex-1">
              <TreasureConfigPanel
                state={treasureState}
                questionCount={worksheetCart.length}
                baseDurationMin={effectiveWorksheetDurationMin}
                onChangeBaseDurationMin={(nextMin) => {
                  setWorksheetDurationMode('custom');
                  setWorksheetBaseMin(nextMin);
                }}
                renderDurationControl
                onToggleUnlimited={(unlimited) =>
                  setWorksheetDurationMode(unlimited ? 'unlimited' : 'custom')
                }
                showTwinOptions={false}
                headerTitle="학습지 보물회수 반복 & 타임어택 시스템"
                headerSubtitle="교재 취약 문항을 세트 분할 + 기억소환 + 타임어택으로 완벽 정복합니다"
              />
            </div>
            <div className="px-6 py-3.5 border-t border-slate-100 bg-slate-50 flex justify-end shrink-0">
              <button
                type="button"
                onClick={() => setShowTreasureConfigModal(false)}
                className="px-5 py-2 rounded-xl bg-slate-900 hover:bg-indigo-600 text-white text-xs font-black cursor-pointer"
              >
                설정 완료
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── A4 학습지 인쇄 / PDF 모달 ── */}
      {printModalExam && (
        <ExamPrintModal
          isOpen={Boolean(printModalExam)}
          onClose={() => setPrintModalExam(null)}
          exam={printModalExam}
          students={students}
        />
      )}

      {/* ── 👁️ 호버 문제 이미지 대형 플로팅 팝업 (타일 비중첩 + pointer-events-none) ── */}
      {hoverPreviewEnabled && hoverPreview && (
        <div
          style={getHoverPopupStyle(hoverPreview.anchorRect)}
          className="fixed z-[80] pointer-events-none bg-white rounded-3xl border-2 border-indigo-300 shadow-2xl overflow-hidden flex flex-col animate-in fade-in zoom-in-95 duration-150"
        >
          <div className="px-4 py-2.5 bg-slate-900 text-white flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <Eye size={14} className="text-indigo-400 shrink-0" />
              <span className="text-xs font-black truncate">
                {hoverPreview.item.question_number
                  ? `${hoverPreview.item.question_number}번`
                  : hoverPreview.item.name.replace(/\.html?$/i, '')}
              </span>
              {hoverPreview.tier && (
                <span
                  className={`text-[10px] font-black px-2 py-0.5 rounded-full border shrink-0 ${
                    getTierBadgeMeta(hoverPreview.tier).cls
                  }`}
                >
                  {getTierBadgeMeta(hoverPreview.tier).label}
                </span>
              )}
            </div>
            {cartIdSet.has(hoverPreview.item.id) && (
              <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-indigo-500 text-white shrink-0">
                ✓ 장바구니 담김
              </span>
            )}
          </div>

          <div className="p-3 bg-white flex-1 overflow-hidden flex items-center justify-center min-h-[200px] relative">
            {hoverResolving ? (
              <div className="py-12 px-4 flex flex-col items-center justify-center gap-2">
                <Loader2 size={26} className="animate-spin text-indigo-600" />
                <span className="text-[11px] font-bold text-slate-500">
                  문제 이미지 찾는 중...
                </span>
              </div>
            ) : hoverPreview.imgSrc ? (
              hoverImageError ? (
                <div className="py-10 px-4 text-center space-y-1.5">
                  <p className="text-xs font-black text-rose-600">
                    문제 이미지를 불러오지 못했습니다
                  </p>
                  <p className="text-[11px] font-bold text-slate-400">
                    문항을 클릭한 뒤 [문제 보기] 버튼으로 확인해 주세요.
                  </p>
                </div>
              ) : (
                <>
                  {hoverImageLoading && (
                    <div className="absolute inset-0 bg-white/85 flex flex-col items-center justify-center gap-2 z-10">
                      <Loader2 size={26} className="animate-spin text-indigo-600" />
                      <span className="text-[11px] font-bold text-slate-500">
                        문제 이미지 불러오는 중...
                      </span>
                    </div>
                  )}
                  <img
                    src={hoverPreview.imgSrc}
                    alt={hoverPreview.item.name}
                    onLoad={() => {
                      if (hoverPreview.imgSrc) {
                        loadedHoverImgUrlsRef.current.add(hoverPreview.imgSrc);
                      }
                      setHoverImageLoading(false);
                    }}
                    onError={() => {
                      const currentSrc = hoverPreview.imgSrc;
                      const fb = currentSrc ? getDriveProxyFallbackUrl(currentSrc) : null;
                      if (fb && fb !== currentSrc) {
                        contentMemCacheRef.current.set(
                          `${hoverPreview.item.drive_id}_problem_img`,
                          fb
                        );
                        setHoverImageLoading(!loadedHoverImgUrlsRef.current.has(fb));
                        setHoverPreview((prev) =>
                          prev && prev.item.drive_id === hoverPreview.item.drive_id
                            ? { ...prev, imgSrc: fb }
                            : prev
                        );
                        return;
                      }
                      setHoverImageLoading(false);
                      setHoverImageError(true);
                    }}
                    className="max-w-full max-h-[58vh] object-contain rounded-xl"
                  />
                </>
              )
            ) : (
              <div className="py-10 px-4 text-center space-y-1.5">
                <p className="text-xs font-black text-slate-700">
                  등록된 문제 이미지가 없습니다 (업데이트 예정)
                </p>
                <p className="text-[11px] font-bold text-slate-400">
                  클릭 후 [문제 보기] 또는 [해설 보기]로 확인해 주세요.
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
