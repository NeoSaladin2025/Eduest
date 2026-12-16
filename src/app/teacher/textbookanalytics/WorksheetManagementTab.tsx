'use client';

import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Eye,
  FileText,
  Gem,
  Loader2,
  Printer,
  RotateCcw,
  Search,
  Send,
  Sparkles,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { ExamPaper, ExamQuestion } from '@/app/api/test2/exam/route';
import { ExamFilterChip } from '@/app/api/test2/filter-chips/route';
import { StudentSubmission } from '@/app/api/test2/student-exams/route';
import FilterChipBadge from '@/app/teacher/exammgr/FilterChipBadge';
import TreasureConfigPanel from '@/app/teacher/exammgr/TreasureConfigPanel';
import { useTreasureConfigState } from '@/app/teacher/exammgr/useTreasureConfigState';
import TreasureDetailModal from '@/app/teacher/exammgr/TreasureDetailModal';
import ExamResetModal, { ExamResetTarget } from '@/app/teacher/exammgr/ExamResetModal';
import {
  computeInstallmentProgress,
  getEffectiveWrongQuestionsForExam,
  parseExamRoundAndBaseTitle,
} from '@/app/teacher/exammgr/treasureTypes';
import {
  SimpleStudentOption,
  TeacherWorksheetSummary,
} from '@/lib/textbookPublishTypes';

type StatusFilter =
  | 'all'
  | 'unsubmitted'
  | 'pending_review'
  | 'submitted'
  | 'normal'
  | 'treasure';

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '-';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}.${m}.${day} ${hh}:${mm}`;
}

function getNextTreasureTitle(wsTitle: string, currentRound?: number | null): {
  nextTitle: string;
  nextRound: number;
  baseTitle: string;
} {
  const cleaned = parseExamRoundAndBaseTitle(
    wsTitle.replace(/^\[학습지\]\s*/g, '').trim()
  ).cleanBaseTitle.trim();
  const roundMatch = wsTitle.match(/보물회수\s*(\d+)\s*회차/);
  const parsedRound = currentRound || (roundMatch ? Number(roundMatch[1]) : 0);
  const nextRound = parsedRound > 0 ? parsedRound + 1 : 1;
  return {
    nextTitle: `[학습지] [보물회수 ${nextRound}회차] ${cleaned || '오답 집중 학습지'}`,
    nextRound,
    baseTitle: cleaned || wsTitle,
  };
}

export default function WorksheetManagementTab({
  canEdit,
  student,
  worksheets,
  filterChips,
  loading,
  onOpenPrintModal,
  onRefreshStudent,
}: {
  canEdit: boolean;
  student: SimpleStudentOption | null;
  worksheets: TeacherWorksheetSummary[];
  filterChips: ExamFilterChip[];
  loading: boolean;
  onOpenPrintModal: (exam: ExamPaper) => void;
  onRefreshStudent: () => Promise<void>;
}) {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [selectedChipIds, setSelectedChipIds] = useState<string[]>([]);
  const [uncategorizedOnly, setUncategorizedOnly] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [expandedRoundIds, setExpandedRoundIds] = useState<Set<string>>(new Set());

  const [detailLoadingId, setDetailLoadingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // 💎 보물회수 회차별 상세 분석 모달 (테스트와 동일 엔진)
  const [detailModal, setDetailModal] = useState<{
    initialExam: ExamPaper;
    initialSubmission: StudentSubmission | null;
    allExams: ExamPaper[];
    allSubmissions: StudentSubmission[];
    resetArchives: any[];
  } | null>(null);
  const [solutionModalDriveId, setSolutionModalDriveId] = useState<string | null>(null);
  const [previewQuestion, setPreviewQuestion] = useState<ExamQuestion | null>(null);
  const [resetTargets, setResetTargets] = useState<ExamResetTarget[]>([]);

  // 필터칩 편집 모달
  const [chipEditTarget, setChipEditTarget] = useState<TeacherWorksheetSummary | null>(null);
  const [chipDraftIds, setChipDraftIds] = useState<string[]>([]);
  const [savingChips, setSavingChips] = useState<boolean>(false);

  // 💎 오답 -> 보물회수 즉시 생성 모달 (공용 할부·기억소환 상태 훅 사용)
  const [treasureModal, setTreasureModal] = useState<{
    sourceSummary?: TeacherWorksheetSummary;
    sourceExam: ExamPaper;
    wrongQuestions: ExamQuestion[];
  } | null>(null);
  const [thTitle, setThTitle] = useState<string>('');
  const [thDurationMode, setThDurationMode] = useState<'custom' | 'unlimited'>('custom');
  const [thBaseMin, setThBaseMin] = useState<number>(15);
  const [thChipIds, setThChipIds] = useState<string[]>([]);
  const [creatingTreasure, setCreatingTreasure] = useState<boolean>(false);
  const treasureState = useTreasureConfigState({ defaultEnabled: true, defaultRounds: 3 });

  const chipMap = useMemo(() => {
    const map = new Map<string, ExamFilterChip>();
    filterChips.forEach((c) => map.set(c.id, c));
    return map;
  }, [filterChips]);

  // 최근 배정 순 기본 정렬
  const sortedWorksheets = useMemo(
    () =>
      [...worksheets].sort((a, b) =>
        (b.created_at || '').localeCompare(a.created_at || '')
      ),
    [worksheets]
  );

  const statusCounts = useMemo(() => {
    let unsubmitted = 0;
    let pending_review = 0;
    let submitted = 0;
    let normal = 0;
    let treasure = 0;
    for (const w of sortedWorksheets) {
      if (!w.is_submitted) unsubmitted += 1;
      else if (w.submission?.has_pending_review) pending_review += 1;
      else submitted += 1;

      if (w.is_treasure_hunt) treasure += 1;
      else normal += 1;
    }
    return {
      all: sortedWorksheets.length,
      unsubmitted,
      pending_review,
      submitted,
      normal,
      treasure,
    };
  }, [sortedWorksheets]);

  const filteredWorksheets = useMemo(() => {
    const kw = searchQuery.trim().toLowerCase();
    return sortedWorksheets.filter((w) => {
      if (statusFilter === 'unsubmitted' && w.is_submitted) return false;
      if (statusFilter === 'pending_review' && (!w.is_submitted || !w.submission?.has_pending_review))
        return false;
      if (statusFilter === 'submitted' && (!w.is_submitted || w.submission?.has_pending_review))
        return false;
      if (statusFilter === 'normal' && w.is_treasure_hunt) return false;
      if (statusFilter === 'treasure' && !w.is_treasure_hunt) return false;

      if (kw && !w.title.toLowerCase().includes(kw)) return false;

      if (uncategorizedOnly) {
        if (Array.isArray(w.filter_chip_ids) && w.filter_chip_ids.length > 0) return false;
      } else if (selectedChipIds.length > 0) {
        const wChips = Array.isArray(w.filter_chip_ids) ? w.filter_chip_ids : [];
        if (!selectedChipIds.every((cid) => wChips.includes(cid))) return false;
      }

      return true;
    });
  }, [sortedWorksheets, statusFilter, searchQuery, uncategorizedOnly, selectedChipIds]);

  async function fetchWorksheetDetail(
    examId: string
  ): Promise<{ exam: ExamPaper; submission: StudentSubmission | null } | null> {
    if (!student?.id) return null;
    setDetailLoadingId(examId);
    try {
      const qs = new URLSearchParams({
        mode: 'teacher_worksheet_detail',
        studentId: student.id,
        examId,
      });
      const res = await fetch(`/api/textbook/publish?${qs.toString()}`);
      const data = await res.json();
      if (!data?.success || !data.exam) {
        alert(data?.error || '학습지 상세 정보를 불러오지 못했습니다.');
        return null;
      }
      return {
        exam: data.exam as ExamPaper,
        submission: (data.submission || null) as StudentSubmission | null,
      };
    } catch (e: any) {
      alert(e?.message || '학습지 조회 중 오류가 발생했습니다.');
      return null;
    } finally {
      setDetailLoadingId(null);
    }
  }

  const handleOpenResult = async (w: TeacherWorksheetSummary) => {
    if (!student?.id) return;
    setDetailLoadingId(w.id);
    try {
      const [bundleRes, detailRes] = await Promise.all([
        fetch(
          `/api/test2/student-exams?mode=teacher_student_bundle&studentId=${encodeURIComponent(
            student.id
          )}`,
          { cache: 'no-store' }
        ).then((r) => r.json()),
        fetch(
          `/api/textbook/publish?${new URLSearchParams({
            mode: 'teacher_worksheet_detail',
            studentId: student.id,
            examId: w.id,
          }).toString()}`
        ).then((r) => r.json()),
      ]);

      const initialExam = detailRes?.exam as ExamPaper | undefined;
      if (!initialExam) {
        alert(detailRes?.error || '학습지 상세 정보를 불러오지 못했습니다.');
        return;
      }
      const initialSubmission = (detailRes?.submission || null) as StudentSubmission | null;

      const rawExams: ExamPaper[] = Array.isArray(bundleRes?.exams) ? bundleRes.exams : [];
      const worksheetExams = rawExams.filter(
        (e) =>
          e.id === initialExam.id ||
          e.paper_category === 'worksheet' ||
          e.title?.startsWith('[학습지]')
      );
      if (!worksheetExams.some((e) => e.id === initialExam.id)) {
        worksheetExams.push(initialExam);
      }
      const allSubmissions: StudentSubmission[] = Array.isArray(bundleRes?.submissions)
        ? bundleRes.submissions
        : initialSubmission
        ? [initialSubmission]
        : [];
      const resetArchives: any[] = Array.isArray(bundleRes?.resetArchives)
        ? bundleRes.resetArchives
        : [];

      setDetailModal({
        initialExam,
        initialSubmission,
        allExams: worksheetExams,
        allSubmissions,
        resetArchives,
      });
    } catch (e: any) {
      alert(e?.message || '학습지 상세 조회 중 오류가 발생했습니다.');
    } finally {
      setDetailLoadingId(null);
    }
  };

  const handleOpenReset = async (w: TeacherWorksheetSummary) => {
    if (!student) return;
    const detail = await fetchWorksheetDetail(w.id);
    if (!detail || !detail.submission) {
      alert('초기화할 제출 기록이 없습니다.');
      return;
    }
    setResetTargets([
      {
        exam: detail.exam,
        student: { id: student.id, name: student.name, grade: student.grade },
        submission: detail.submission,
      },
    ]);
  };

  const handlePrint = async (w: TeacherWorksheetSummary) => {
    const detail = await fetchWorksheetDetail(w.id);
    if (detail?.exam) onOpenPrintModal(detail.exam);
  };

  const openTreasureModalFromExam = (
    sourceExam: ExamPaper,
    wrongQuestions: ExamQuestion[],
    sourceSummary?: TeacherWorksheetSummary,
    linkedTreasureTemplateId?: string
  ) => {
    const { nextTitle } = getNextTreasureTitle(
      sourceSummary?.title || sourceExam.title,
      sourceSummary?.wrong_round ?? sourceExam.wrong_round
    );
    const recommendedMin = Math.max(10, Math.min(40, wrongQuestions.length * 3));
    setThTitle(nextTitle);
    setThDurationMode('custom');
    setThBaseMin(recommendedMin);
    setThChipIds(
      Array.isArray(sourceSummary?.filter_chip_ids)
        ? [...sourceSummary.filter_chip_ids]
        : Array.isArray(sourceExam.filter_chip_ids)
        ? [...sourceExam.filter_chip_ids]
        : []
    );
    treasureState.setTreasureEnabled(true);
    treasureState.resetInstallmentPerExamOverrides(wrongQuestions.length, recommendedMin);

    if (linkedTreasureTemplateId) {
      const linkedTpl = treasureState.treasureTemplates.find(
        (t) => t.id === linkedTreasureTemplateId
      );
      if (linkedTpl) treasureState.applyTreasureTemplate(linkedTpl);
    } else if (wrongQuestions.length >= 10 && !treasureState.installmentEnabled) {
      treasureState.setInstallmentEnabled(true);
    }

    setTreasureModal({
      sourceSummary,
      sourceExam,
      wrongQuestions,
    });
  };

  const handleOpenCreateTreasure = async (w: TeacherWorksheetSummary) => {
    const detail = await fetchWorksheetDetail(w.id);
    if (!detail) return;
    const extracted = getEffectiveWrongQuestionsForExam(detail.exam, detail.submission);
    if (extracted.wrongQuestions.length === 0) {
      if (extracted.isInstallment && extracted.hasUnattemptedSets) {
        alert(
          `🧩 '${student?.name || '학생'}' 학생은 현재까지 응시한 ${extracted.totalAttemptedCount}문항을 모두 정답 처리했습니다!\n(아직 풀지 않은 남은 할부 세트가 있어 추가 오답이 없습니다.)`
        );
      } else {
        alert(`🎉 '${student?.name || '학생'}' 학생은 이 학습지에서 틀린 문항이 없습니다!`);
      }
      return;
    }
    openTreasureModalFromExam(detail.exam, extracted.wrongQuestions, w);
  };

  const handleConfirmCreateTreasure = async (alsoPrint: boolean) => {
    if (!treasureModal || !student?.id) return;
    const { sourceSummary, sourceExam, wrongQuestions } = treasureModal;
    const { nextRound, baseTitle } = getNextTreasureTitle(
      sourceSummary?.title || sourceExam.title,
      sourceSummary?.wrong_round ?? sourceExam.wrong_round
    );

    const effectiveDurationMin =
      thDurationMode === 'unlimited' ? 0 : Math.max(1, thBaseMin);

    setCreatingTreasure(true);
    try {
      const treasureConfig = treasureState.buildTreasureConfigPayload(
        wrongQuestions.map((q) => q.id),
        effectiveDurationMin,
        { allowTwinRecall: false }
      );
      const isTreasureOn = Boolean(treasureConfig?.enabled);

      const res = await fetch('/api/test2/exam', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title:
            thTitle.trim() ||
            `[학습지] [${isTreasureOn ? `보물회수 ${nextRound}회차` : `오답 ${nextRound}회차`}] ${baseTitle}`,
          grade: student.grade || sourceExam.grade || '공통',
          duration_min: effectiveDurationMin,
          questions: wrongQuestions,
          assigned_student_ids: [student.id],
          target_student_id: student.id,
          target_student_name: student.name,
          parent_exam_id: sourceExam.id,
          is_wrong_review: true,
          is_treasure_hunt: isTreasureOn,
          paper_category: 'worksheet',
          treasure_config: treasureConfig,
          wrong_round: nextRound,
          base_exam_title: baseTitle,
          filter_chip_ids: thChipIds,
        }),
      });
      const data = await res.json();
      if (!data?.success) {
        alert(data?.error || '보물회수 학습지 생성에 실패했습니다.');
        return;
      }

      setTreasureModal(null);
      setDetailModal(null);
      await onRefreshStudent();
      const totalRoundsDisplay =
        treasureConfig?.total_rounds || treasureState.treasureRounds;
      const roundSummaryLabel = treasureConfig?.installment?.enabled
        ? `🧩 할부 ${treasureConfig.installment.sets.length}세트·총 ${totalRoundsDisplay}바퀴`
        : `${totalRoundsDisplay}회차`;
      alert(
        `💎 ${student.name} 학생에게 오답 ${wrongQuestions.length}문항 ${
          isTreasureOn ? `보물회수(${roundSummaryLabel})` : '오답 복습'
        } 학습지가 온라인 배정되었습니다!`
      );
      if (alsoPrint && data.exam) {
        onOpenPrintModal(data.exam as ExamPaper);
      }
    } catch (e: any) {
      alert(e?.message || '보물회수 생성 중 오류가 발생했습니다.');
    } finally {
      setCreatingTreasure(false);
    }
  };

  const handleSaveChips = async () => {
    if (!chipEditTarget) return;
    setSavingChips(true);
    try {
      const res = await fetch('/api/test2/exam', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'batch_chips',
          examIds: [chipEditTarget.id],
          mode: 'replace',
          chipIds: chipDraftIds,
        }),
      });
      const data = await res.json();
      if (!data?.success) {
        alert(data?.error || '필터칩 저장에 실패했습니다.');
        return;
      }
      setChipEditTarget(null);
      await onRefreshStudent();
    } catch (e: any) {
      alert(e?.message || '필터칩 저장 중 오류가 발생했습니다.');
    } finally {
      setSavingChips(false);
    }
  };

  const handleDeleteWorksheet = async (w: TeacherWorksheetSummary) => {
    if (!confirm(`'${w.title}' 학습지를 삭제하시겠습니까?\n(학생 화면 배정 및 제출 기록이 함께 정리됩니다.)`)) {
      return;
    }
    setDeletingId(w.id);
    try {
      const res = await fetch(`/api/test2/exam?examId=${encodeURIComponent(w.id)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!data?.success) {
        alert(data?.error || '학습지 삭제에 실패했습니다.');
        return;
      }
      await onRefreshStudent();
    } catch (e: any) {
      alert(e?.message || '학습지 삭제 중 오류가 발생했습니다.');
    } finally {
      setDeletingId(null);
    }
  };

  if (!student) {
    return (
      <div className="bg-white rounded-3xl border border-slate-200 p-14 text-center text-xs text-slate-400">
        상단에서 학생을 먼저 선택해주세요.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* ── 상단 필터 툴바 (상태 필터 + 기존 커스텀 필터칩 + 검색) ── */}
      <div className="bg-white rounded-3xl border border-slate-200 p-4 shadow-xs space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 flex-wrap">
            {[
              { id: 'all' as const, label: `전체 ${statusCounts.all}` },
              { id: 'unsubmitted' as const, label: `⚪ 미제출 ${statusCounts.unsubmitted}` },
              { id: 'submitted' as const, label: `🟢 제출완료 ${statusCounts.submitted}` },
              ...(statusCounts.pending_review > 0
                ? [{ id: 'pending_review' as const, label: `🟠 채점대기 ${statusCounts.pending_review}` }]
                : []),
              { id: 'normal' as const, label: `📄 일반 ${statusCounts.normal}` },
              { id: 'treasure' as const, label: `💎 보물회수 ${statusCounts.treasure}` },
            ].map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setStatusFilter(pill.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-black transition-colors cursor-pointer ${
                  statusFilter === pill.id
                    ? 'bg-slate-900 text-white shadow-2xs'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>

          <div className="relative w-full lg:w-64">
            <Search size={13} className="absolute left-3 top-2.5 text-slate-400" />
            <input
              type="text"
              placeholder="학습지 제목 검색..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 focus:outline-none focus:border-indigo-500"
            />
          </div>
        </div>

        {/* 기존 커스텀 필터칩 다중 필터 바 */}
        {filterChips.length > 0 && (
          <div className="pt-2.5 border-t border-slate-100 flex items-center gap-1.5 flex-wrap text-xs">
            <span className="font-bold text-slate-400 mr-1 flex items-center gap-1">
              <Tag size={12} />
              <span>분류 필터칩:</span>
            </span>
            <button
              type="button"
              onClick={() => {
                setSelectedChipIds([]);
                setUncategorizedOnly(false);
              }}
              className={`px-2.5 py-1 rounded-lg font-bold text-[11px] cursor-pointer ${
                selectedChipIds.length === 0 && !uncategorizedOnly
                  ? 'bg-indigo-600 text-white font-black'
                  : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
              }`}
            >
              전체
            </button>
            {filterChips.map((chip) => {
              const matchCount = sortedWorksheets.filter(
                (w) => Array.isArray(w.filter_chip_ids) && w.filter_chip_ids.includes(chip.id)
              ).length;
              const isSelected = selectedChipIds.includes(chip.id);
              return (
                <FilterChipBadge
                  key={chip.id}
                  chip={chip}
                  size="sm"
                  isActive={isSelected}
                  count={matchCount}
                  className={matchCount === 0 && !isSelected ? 'opacity-45' : ''}
                  onClick={() => {
                    setUncategorizedOnly(false);
                    setSelectedChipIds((prev) =>
                      prev.includes(chip.id)
                        ? prev.filter((id) => id !== chip.id)
                        : [...prev, chip.id]
                    );
                  }}
                />
              );
            })}
            <button
              type="button"
              onClick={() => {
                setSelectedChipIds([]);
                setUncategorizedOnly((prev) => !prev);
              }}
              className={`px-2.5 py-1 rounded-lg font-bold text-[11px] border cursor-pointer ${
                uncategorizedOnly
                  ? 'bg-slate-800 text-white border-slate-800'
                  : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-50'
              }`}
            >
              🏷️ 미분류
            </button>
          </div>
        )}
      </div>

      {/* ── 학습지 목록 (최근 배정 순) ── */}
      {loading ? (
        <div className="bg-white rounded-3xl border border-slate-200 p-14 flex items-center justify-center gap-2 text-xs font-bold text-slate-500">
          <Loader2 size={18} className="animate-spin text-indigo-600" />
          <span>{student.name} 학생 학습지 내역 불러오는 중...</span>
        </div>
      ) : filteredWorksheets.length === 0 ? (
        <div className="bg-white rounded-3xl border border-dashed border-slate-300 p-14 text-center space-y-2">
          <FileText size={32} className="mx-auto text-slate-300" />
          <div className="text-sm font-black text-slate-600">
            {sortedWorksheets.length === 0
              ? `${student.name} 학생에게 온라인 배정된 학습지가 아직 없습니다.`
              : '선택한 필터 조건에 맞는 학습지가 없습니다.'}
          </div>
          <p className="text-xs text-slate-400">
            [📚 교재 관리] 탭에서 취약 문항을 선택해 온라인 배정하면 이곳에 즉시 등록됩니다.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredWorksheets.map((w) => {
            const sub = w.submission;
            const totalQ = sub?.total_questions || w.question_count || 0;
            const correctQ = sub?.correct_count || 0;
            const wrongQ = sub ? Math.max(0, totalQ - correctQ) : 0;
            const isRoundExpanded = expandedRoundIds.has(w.id);
            const roundHist = Array.isArray(sub?.round_history) ? sub!.round_history : [];
            const isBusyDetail = detailLoadingId === w.id;
            const isBusyDelete = deletingId === w.id;

            return (
              <div
                key={w.id}
                className="bg-white rounded-3xl border border-slate-200 p-4 md:p-5 shadow-xs hover:border-indigo-200 transition-colors space-y-3"
              >
                <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
                  {/* 좌측: 구분/상태/제목/필터칩/배정·제출 시점 */}
                  <div className="space-y-2 min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      {w.is_treasure_hunt ? (() => {
                        const instCfg = w.treasure_config?.installment;
                        const isInst = Boolean(
                          instCfg?.enabled && Array.isArray(instCfg.sets) && instCfg.sets.length > 0
                        );
                        const instProg = isInst
                          ? computeInstallmentProgress(instCfg, roundHist)
                          : null;
                        return (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-black bg-gradient-to-r from-purple-600 to-indigo-600 text-white shadow-2xs">
                            <Gem size={11} />
                            <span>
                              {instProg
                                ? `보물회수 · 🧩 할부 ${instProg.sets.length}세트 (${instProg.completedCourseRounds}/${instProg.totalCourseRounds}바퀴)`
                                : `보물회수 ${
                                    w.wrong_round
                                      ? `${w.wrong_round}회차`
                                      : `${w.treasure_config?.total_rounds || ''}회`
                                  }`}
                            </span>
                          </span>
                        );
                      })() : (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-black bg-indigo-50 text-indigo-700 border border-indigo-200">
                          <FileText size={11} />
                          <span>일반 학습지</span>
                        </span>
                      )}

                      {!w.is_submitted ? (
                        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-black bg-slate-100 text-slate-600 border border-slate-200">
                          ⚪ 미제출 (온라인 배포됨)
                        </span>
                      ) : sub?.has_pending_review ? (
                        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-black bg-amber-100 text-amber-800 border border-amber-200">
                          🟠 서술형 채점대기 ({sub.pending_count})
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-black bg-emerald-100 text-emerald-700 border border-emerald-200">
                          <CheckCircle2 size={11} />
                          <span>제출 완료</span>
                        </span>
                      )}

                      <span className="text-[11px] font-bold text-slate-400">
                        총 {w.question_count}문항
                        {w.duration_min > 0 ? ` · ${w.duration_min}분` : ''}
                      </span>

                      {Array.isArray(w.filter_chip_ids) &&
                        w.filter_chip_ids.map((cid) => {
                          const chip = chipMap.get(cid);
                          return chip ? (
                            <FilterChipBadge key={cid} chip={chip} size="xs" isActive />
                          ) : null;
                        })}
                    </div>

                    <h3 className="text-sm md:text-base font-black text-slate-800 truncate">
                      {w.title}
                    </h3>

                    <div className="flex items-center gap-4 flex-wrap text-xs text-slate-500 font-bold">
                      <span className="inline-flex items-center gap-1">
                        <Calendar size={12} className="text-slate-400" />
                        <span>배정: {formatDateTime(w.created_at)}</span>
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 ${
                          sub?.submitted_at ? 'text-indigo-700 font-black' : 'text-slate-400'
                        }`}
                      >
                        <Clock size={12} />
                        <span>
                          제출 시점: {sub?.submitted_at ? formatDateTime(sub.submitted_at) : '미제출'}
                        </span>
                      </span>
                    </div>
                  </div>

                  {/* 우측: 점수 + 액션 버튼 */}
                  <div className="flex items-center gap-3 flex-wrap justify-between xl:justify-end shrink-0">
                    {/* 점수 박스 */}
                    <div
                      className={`px-4 py-2 rounded-2xl border text-center min-w-[125px] ${
                        !w.is_submitted
                          ? 'bg-slate-50 border-slate-200 text-slate-400'
                          : wrongQ === 0
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : 'bg-indigo-50 border-indigo-200 text-indigo-900'
                      }`}
                    >
                      <div className="text-[10px] font-bold opacity-80">점수 / 정오답</div>
                      <div className="text-sm font-black mt-0.5">
                        {!w.is_submitted ? (
                          '-'
                        ) : (
                          <>
                            <span>{sub?.score ?? 0}점</span>{' '}
                            <span className="text-xs font-bold opacity-80">
                              ({correctQ}/{totalQ}
                              {wrongQ > 0 ? ` · 오답 ${wrongQ}` : ''})
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    {/* 액션 버튼 모음 */}
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {canEdit && w.is_submitted && wrongQ > 0 && (
                        <button
                          type="button"
                          onClick={() => handleOpenCreateTreasure(w)}
                          disabled={isBusyDetail}
                          className="px-3 py-2 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 text-white text-xs font-black flex items-center gap-1 shadow-xs cursor-pointer disabled:opacity-50"
                          title="틀린 문항만 추출해 즉시 보물회수 학습지로 생성·배정"
                        >
                          {isBusyDetail ? (
                            <Loader2 size={13} className="animate-spin" />
                          ) : (
                            <Sparkles size={13} />
                          )}
                          <span>오답 보물회수 ({wrongQ})</span>
                        </button>
                      )}

                      {w.is_submitted && (
                        <button
                          type="button"
                          onClick={() => handleOpenResult(w)}
                          disabled={isBusyDetail}
                          className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-black flex items-center gap-1 cursor-pointer"
                          title="할부 세트·바퀴별 정오답 상세 분석 및 수동 채점/선별"
                        >
                          <Eye size={13} />
                          <span>상세 · 정오답</span>
                        </button>
                      )}

                      {canEdit && w.is_submitted && (
                        <button
                          type="button"
                          onClick={() => handleOpenReset(w)}
                          disabled={isBusyDetail}
                          className="px-3 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-xs font-black flex items-center gap-1 cursor-pointer"
                          title="할부 세트·바퀴 선택 초기화 또는 전체 초기화"
                        >
                          <RotateCcw size={13} />
                          <span>초기화</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => handlePrint(w)}
                        disabled={isBusyDetail}
                        className="px-3 py-2 rounded-xl bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 text-xs font-black flex items-center gap-1 cursor-pointer"
                      >
                        <Printer size={13} />
                        <span>인쇄</span>
                      </button>

                      {canEdit && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setChipEditTarget(w);
                              setChipDraftIds(
                                Array.isArray(w.filter_chip_ids) ? [...w.filter_chip_ids] : []
                              );
                            }}
                            className="p-2 rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-600 border border-slate-200 cursor-pointer"
                            title="분류 필터칩 편집"
                          >
                            <Tag size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteWorksheet(w)}
                            disabled={isBusyDelete}
                            className="p-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 cursor-pointer disabled:opacity-40"
                            title="학습지 삭제"
                          >
                            {isBusyDelete ? (
                              <Loader2 size={13} className="animate-spin" />
                            ) : (
                              <Trash2 size={13} />
                            )}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {/* 보물회수 회차별 제출 히스토리 펼치기 */}
                {roundHist.length > 0 && (
                  <div className="pt-2 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => {
                        setExpandedRoundIds((prev) => {
                          const next = new Set(prev);
                          if (next.has(w.id)) next.delete(w.id);
                          else next.add(w.id);
                          return next;
                        });
                      }}
                      className="text-[11px] font-black text-indigo-600 hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      {isRoundExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                      <span>회차별 제출 시점 &amp; 점수 보기 ({roundHist.length}건)</span>
                    </button>

                    {isRoundExpanded && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {roundHist.map((rh: any, idx: number) => (
                          <div
                            key={idx}
                            className="px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-[11px] font-bold text-slate-700"
                          >
                            <span className="font-black text-indigo-700">
                              {rh.set_index !== undefined
                                ? `${rh.set_index + 1}세트 ${rh.set_round || 1}바퀴`
                                : `${rh.round || idx + 1}회차`}
                            </span>{' '}
                            · {rh.score ?? 0}점 ({rh.correct_count ?? 0}/{rh.total_questions ?? 0}) ·{' '}
                            <span className="text-slate-500">
                              {formatDateTime(rh.submitted_at)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* ── 💎 할부·다회차 보물회수 상세 리포트 & 선별 모달 (테스트와 동일 엔진) ── */}
      {detailModal && student && (
        <TreasureDetailModal
          student={{ id: student.id, name: student.name, grade: student.grade }}
          initialExam={detailModal.initialExam}
          initialSubmission={detailModal.initialSubmission}
          allExams={detailModal.allExams}
          allSubmissions={detailModal.allSubmissions}
          resetArchives={detailModal.resetArchives}
          onClose={() => setDetailModal(null)}
          onCreateWrongExam={(_st, sub, ex, opts) => {
            const targetEx = ex || detailModal.initialExam;
            const selectedQs =
              opts?.selectedQuestions && opts.selectedQuestions.length > 0
                ? opts.selectedQuestions
                : getEffectiveWrongQuestionsForExam(targetEx, sub).wrongQuestions;
            if (selectedQs.length === 0) {
              alert(`🎉 '${student.name}' 학생은 선택할 오답 문항이 없습니다!`);
              return;
            }
            openTreasureModalFromExam(
              targetEx,
              selectedQs,
              worksheets.find((ws) => ws.id === targetEx.id),
              opts?.linkedTreasureTemplateId
            );
          }}
          generationTemplates={treasureState.treasureTemplates}
          isCreatingWrongExam={creatingTreasure}
          onOverrideGrade={
            canEdit
              ? async (sId, eId, qId, nextIsCorrect, coords) => {
                  const res = await fetch('/api/test2/student-exams', {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      studentId: sId,
                      examId: eId,
                      questionId: qId,
                      isCorrect: nextIsCorrect,
                      ...(coords?.setIndex !== undefined ? { setIndex: coords.setIndex } : {}),
                      ...(coords?.setRound !== undefined ? { setRound: coords.setRound } : {}),
                      ...(coords?.round !== undefined ? { round: coords.round } : {}),
                    }),
                  });
                  const data = await res.json();
                  if (!data?.success || !data.submission) {
                    alert(data?.error || '채점 수정에 실패했습니다.');
                    return null;
                  }
                  setDetailModal((prev) =>
                    prev
                      ? {
                          ...prev,
                          initialSubmission:
                            prev.initialExam.id === eId ? data.submission : prev.initialSubmission,
                          allSubmissions: prev.allSubmissions.some((s) => s.exam_id === eId)
                            ? prev.allSubmissions.map((s) =>
                                s.exam_id === eId ? data.submission : s
                              )
                            : [...prev.allSubmissions, data.submission],
                        }
                      : null
                  );
                  await onRefreshStudent();
                  return data.submission;
                }
              : undefined
          }
          onOpenSolutionModal={(driveId) => setSolutionModalDriveId(driveId)}
          onPreviewQuestion={(q) => setPreviewQuestion(q)}
        />
      )}

      {/* ── 할부·다회차 학습지 선택 초기화 모달 ── */}
      <ExamResetModal
        isOpen={resetTargets.length > 0}
        targets={resetTargets}
        onClose={() => setResetTargets([])}
        onSuccess={async () => {
          setResetTargets([]);
          await onRefreshStudent();
        }}
      />

      {/* ── 문항 해설 미리보기 모달 ── */}
      {solutionModalDriveId && (
        <div className="fixed inset-0 z-[70] bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-4xl w-full h-[85vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="p-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <BookOpen size={18} className="text-indigo-600" />
                <h3 className="text-base font-black text-slate-800">문제 정답 및 상세 해설</h3>
              </div>
              <button
                type="button"
                onClick={() => setSolutionModalDriveId(null)}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-500 font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>
            <div className="flex-1 bg-white p-2">
              <iframe
                src={`/api/drive/library/file?fileId=${encodeURIComponent(
                  solutionModalDriveId
                )}&type=html&raw=true`}
                className="w-full h-full border-0 rounded-2xl"
                title="문제 해설"
              />
            </div>
          </div>
        </div>
      )}

      {/* ── 문항 원본 미리보기 모달 ── */}
      {previewQuestion && (
        <div className="fixed inset-0 z-[70] bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-3xl w-full max-h-[85vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="p-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-black text-slate-800">
                {previewQuestion.question_number
                  ? `${previewQuestion.question_number}번`
                  : previewQuestion.name}{' '}
                미리보기 (정답: {previewQuestion.answer || '-'})
              </h3>
              <button
                type="button"
                onClick={() => setPreviewQuestion(null)}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-500 font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>
            <div className="flex-1 overflow-auto p-4 bg-slate-50 flex items-center justify-center">
              {previewQuestion.image_url ? (
                <img
                  src={previewQuestion.image_url}
                  alt={previewQuestion.name}
                  className="max-w-full max-h-[65vh] object-contain rounded-xl bg-white"
                />
              ) : previewQuestion.question_html ? (
                <iframe
                  srcDoc={previewQuestion.question_html}
                  title={previewQuestion.name}
                  className="w-full h-[60vh] border-0 rounded-xl bg-white"
                />
              ) : (
                <p className="text-xs text-slate-500">미리보기 이미지가 없습니다.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── 필터칩 태그 수정 모달 ── */}
      {chipEditTarget && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl w-full max-w-md p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-black text-sm text-slate-800">🏷️ 학습지 필터칩 지정</h3>
              <button
                type="button"
                onClick={() => setChipEditTarget(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <p className="text-xs font-bold text-slate-500 truncate">{chipEditTarget.title}</p>
            <div className="flex flex-wrap gap-2 p-3 bg-slate-50 rounded-2xl border border-slate-200">
              {filterChips.length === 0 ? (
                <span className="text-xs text-slate-400">등록된 필터칩이 없습니다.</span>
              ) : (
                filterChips.map((chip) => {
                  const active = chipDraftIds.includes(chip.id);
                  return (
                    <FilterChipBadge
                      key={chip.id}
                      chip={chip}
                      size="sm"
                      isActive={active}
                      onClick={() =>
                        setChipDraftIds((prev) =>
                          prev.includes(chip.id)
                            ? prev.filter((id) => id !== chip.id)
                            : [...prev, chip.id]
                        )
                      }
                    />
                  );
                })
              )}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setChipEditTarget(null)}
                className="px-4 py-2 rounded-xl bg-slate-100 text-xs font-black text-slate-600 cursor-pointer"
              >
                취소
              </button>
              <button
                type="button"
                onClick={handleSaveChips}
                disabled={savingChips}
                className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-black cursor-pointer disabled:opacity-50"
              >
                {savingChips ? '저장 중...' : '저장'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── 💎 오답 -> 보물회수 즉시 생성 모달 (공용 할부·기억소환 패널) ── */}
      {treasureModal && (
        <div className="fixed inset-0 z-[65] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl w-full max-w-4xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4 shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-purple-100 text-purple-700 flex items-center justify-center">
                  <Gem size={18} />
                </div>
                <div>
                  <h3 className="font-black text-sm text-slate-800">
                    학습지 오답 → 보물회수 · 할부 즉시 생성
                  </h3>
                  <p className="text-[11px] font-bold text-purple-700">
                    {student.name} 학생 오답 {treasureModal.wrongQuestions.length}문항 선택됨
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setTreasureModal(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-4 text-xs flex-1">
              <div>
                <label className="font-black text-slate-600 block mb-1">새 보물회수 학습지 제목</label>
                <input
                  type="text"
                  value={thTitle}
                  onChange={(e) => setThTitle(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-black text-slate-800"
                />
              </div>

              <TreasureConfigPanel
                state={treasureState}
                questionCount={treasureModal.wrongQuestions.length}
                baseDurationMin={thDurationMode === 'unlimited' ? 0 : Math.max(1, thBaseMin)}
                onChangeBaseDurationMin={(nextMin) => {
                  setThDurationMode('custom');
                  setThBaseMin(nextMin);
                }}
                renderDurationControl
                onToggleUnlimited={(unlimited) =>
                  setThDurationMode(unlimited ? 'unlimited' : 'custom')
                }
                showTwinOptions={false}
                isHighOrMany={
                  treasureModal.wrongQuestions.length >= 8 || student.grade.includes('고')
                }
                headerTitle="학습지 보물회수 반복 & 타임어택 시스템"
                headerSubtitle="틀린 문항을 세트 분할 + 기억소환 + 타임어택으로 완벽 회수합니다"
              />

              {filterChips.length > 0 && (
                <div>
                  <label className="font-bold text-slate-600 block mb-1">분류 필터칩 태그</label>
                  <div className="flex flex-wrap gap-1.5 p-2.5 bg-slate-50 border border-slate-200 rounded-2xl">
                    {filterChips.map((chip) => (
                      <FilterChipBadge
                        key={chip.id}
                        chip={chip}
                        size="xs"
                        isActive={thChipIds.includes(chip.id)}
                        onClick={() =>
                          setThChipIds((prev) =>
                            prev.includes(chip.id)
                              ? prev.filter((id) => id !== chip.id)
                              : [...prev, chip.id]
                          )
                        }
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 px-6 py-4 border-t border-slate-100 bg-slate-50/70 shrink-0">
              <button
                type="button"
                onClick={() => setTreasureModal(null)}
                className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 text-xs font-black cursor-pointer"
              >
                취소
              </button>
              <button
                type="button"
                onClick={() => handleConfirmCreateTreasure(false)}
                disabled={creatingTreasure}
                className="px-4 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {creatingTreasure ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
                <span>온라인 배정</span>
              </button>
              <button
                type="button"
                onClick={() => handleConfirmCreateTreasure(true)}
                disabled={creatingTreasure}
                className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-indigo-700 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Printer size={13} />
                <span>배정 + 인쇄</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
