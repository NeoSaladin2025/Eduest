'use client';

import React, { useMemo, useState } from 'react';
import {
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
import {
  getEffectiveWrongQuestionsForExam,
  TreasureConfig,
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
  const cleaned = wsTitle
    .replace(/^\[학습지\]\s*/g, '')
    .replace(/^\[보물회수\s*\d*회차[^\]]*\]\s*/g, '')
    .replace(/^\[보물회수\]\s*/g, '')
    .trim();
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

  // 정오답 상세 보기 모달
  const [resultModal, setResultModal] = useState<{
    exam: ExamPaper;
    submission: StudentSubmission | null;
  } | null>(null);

  // 필터칩 편집 모달
  const [chipEditTarget, setChipEditTarget] = useState<TeacherWorksheetSummary | null>(null);
  const [chipDraftIds, setChipDraftIds] = useState<string[]>([]);
  const [savingChips, setSavingChips] = useState<boolean>(false);

  // 💎 오답 -> 보물회수 즉시 생성 모달
  const [treasureModal, setTreasureModal] = useState<{
    sourceSummary: TeacherWorksheetSummary;
    sourceExam: ExamPaper;
    wrongQuestions: ExamQuestion[];
  } | null>(null);
  const [thTitle, setThTitle] = useState<string>('');
  const [thRounds, setThRounds] = useState<number>(3);
  const [thBaseMin, setThBaseMin] = useState<number>(15);
  const [thPercentRed, setThPercentRed] = useState<number>(10);
  const [thShuffle, setThShuffle] = useState<boolean>(true);
  const [thInstallment, setThInstallment] = useState<boolean>(false);
  const [thChipIds, setThChipIds] = useState<string[]>([]);
  const [creatingTreasure, setCreatingTreasure] = useState<boolean>(false);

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
    const detail = await fetchWorksheetDetail(w.id);
    if (detail) setResultModal(detail);
  };

  const handlePrint = async (w: TeacherWorksheetSummary) => {
    const detail = await fetchWorksheetDetail(w.id);
    if (detail?.exam) onOpenPrintModal(detail.exam);
  };

  const handleOpenCreateTreasure = async (w: TeacherWorksheetSummary) => {
    const detail = await fetchWorksheetDetail(w.id);
    if (!detail) return;
    const extracted = getEffectiveWrongQuestionsForExam(detail.exam, detail.submission);
    if (extracted.wrongQuestions.length === 0) {
      alert(`🎉 '${student?.name || '학생'}' 학생은 이 학습지에서 틀린 문항이 없습니다!`);
      return;
    }
    const { nextTitle } = getNextTreasureTitle(w.title, w.wrong_round);
    setThTitle(nextTitle);
    setThRounds(3);
    setThBaseMin(Math.max(10, Math.min(40, extracted.wrongQuestions.length * 3)));
    setThPercentRed(10);
    setThShuffle(true);
    setThInstallment(extracted.wrongQuestions.length >= 10);
    setThChipIds(Array.isArray(w.filter_chip_ids) ? [...w.filter_chip_ids] : []);
    setTreasureModal({
      sourceSummary: w,
      sourceExam: detail.exam,
      wrongQuestions: extracted.wrongQuestions,
    });
  };

  const handleConfirmCreateTreasure = async (alsoPrint: boolean) => {
    if (!treasureModal || !student?.id) return;
    const { sourceSummary, sourceExam, wrongQuestions } = treasureModal;
    const { nextRound, baseTitle } = getNextTreasureTitle(
      sourceSummary.title,
      sourceSummary.wrong_round
    );

    setCreatingTreasure(true);
    try {
      const sets = [];
      if (thInstallment) {
        const chunkSize = 5;
        for (let i = 0; i < wrongQuestions.length; i += chunkSize) {
          sets.push({
            set_index: sets.length,
            question_ids: wrongQuestions.slice(i, i + chunkSize).map((q) => q.id),
            rounds: thRounds,
          });
        }
      }

      const treasureConfig: TreasureConfig = {
        enabled: true,
        total_rounds: thRounds,
        enable_shuffle: thShuffle,
        time_attack_mode: 'percent',
        base_duration_min: thBaseMin,
        percent_reduction: thPercentRed,
        ...(thInstallment && sets.length > 0
          ? {
              installment: {
                enabled: true,
                chunk_size: 5,
                default_rounds_per_set: thRounds,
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

      const res = await fetch('/api/test2/exam', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: thTitle.trim() || `[학습지] [보물회수 ${nextRound}회차] ${baseTitle}`,
          grade: student.grade || sourceExam.grade || '공통',
          duration_min: thBaseMin,
          questions: wrongQuestions,
          assigned_student_ids: [student.id],
          target_student_id: student.id,
          target_student_name: student.name,
          parent_exam_id: sourceExam.id,
          is_wrong_review: true,
          is_treasure_hunt: true,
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
      await onRefreshStudent();
      alert(
        `💎 ${student.name} 학생에게 오답 ${wrongQuestions.length}문항 보물회수(${thRounds}회차) 학습지가 온라인 배정되었습니다!`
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
                      {w.is_treasure_hunt ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-black bg-gradient-to-r from-purple-600 to-indigo-600 text-white shadow-2xs">
                          <Gem size={11} />
                          <span>
                            보물회수 {w.wrong_round ? `${w.wrong_round}회차` : `${w.treasure_config?.total_rounds || ''}회`}
                          </span>
                        </span>
                      ) : (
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
                        >
                          <Eye size={13} />
                          <span>정오답 보기</span>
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

      {/* ── 정오답 상세 보기 모달 ── */}
      {resultModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl w-full max-w-3xl max-h-[85vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div>
                <h3 className="font-black text-sm">{resultModal.exam.title} — 문항별 정오답</h3>
                {resultModal.submission && (
                  <p className="text-[11px] text-slate-300 mt-0.5">
                    제출: {formatDateTime(resultModal.submission.submitted_at)} ·{' '}
                    {resultModal.submission.score}점 ({resultModal.submission.correct_count}/
                    {resultModal.submission.total_questions})
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setResultModal(null)}
                className="p-1.5 rounded-xl bg-white/10 hover:bg-rose-500 text-white cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-2">
              {resultModal.exam.questions.map((q, idx) => {
                const ans = resultModal.submission?.answers?.[q.id];
                const isOk = ans?.is_correct === true;
                const isPending = ans?.grading_status === 'pending';
                return (
                  <div
                    key={q.id}
                    className={`flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-2xl border text-xs ${
                      isPending
                        ? 'bg-amber-50 border-amber-200'
                        : isOk
                        ? 'bg-emerald-50/70 border-emerald-200'
                        : 'bg-rose-50/70 border-rose-200'
                    }`}
                  >
                    <div className="font-black text-slate-800">
                      {q.question_number ? `${q.question_number}번` : `${idx + 1}번`} ({q.name})
                    </div>
                    <div className="flex items-center gap-3 font-bold">
                      <span className="text-slate-600">
                        학생 답: <strong>{ans?.user_answer || '미입력'}</strong>
                      </span>
                      <span className="text-slate-500">
                        정답: <strong>{q.answer || '-'}</strong>
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-lg font-black ${
                          isPending
                            ? 'bg-amber-200 text-amber-900'
                            : isOk
                            ? 'bg-emerald-600 text-white'
                            : 'bg-rose-600 text-white'
                        }`}
                      >
                        {isPending ? '대기' : isOk ? '○' : '✕'}
                      </span>
                    </div>
                  </div>
                );
              })}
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

      {/* ── 💎 오답 -> 보물회수 즉시 생성 모달 ── */}
      {treasureModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl w-full max-w-lg p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 rounded-xl bg-purple-100 text-purple-700 flex items-center justify-center">
                  <Gem size={18} />
                </div>
                <div>
                  <h3 className="font-black text-sm text-slate-800">
                    학습지 오답 → 보물회수 즉시 생성
                  </h3>
                  <p className="text-[11px] font-bold text-purple-700">
                    {student.name} 학생 오답 {treasureModal.wrongQuestions.length}문항 자동 추출됨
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

            <div className="space-y-3 text-xs">
              <div>
                <label className="font-black text-slate-600 block mb-1">새 보물회수 학습지 제목</label>
                <input
                  type="text"
                  value={thTitle}
                  onChange={(e) => setThTitle(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-black text-slate-800"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="font-bold text-slate-600 block mb-1">회차수</label>
                  <input
                    type="number"
                    min={2}
                    max={10}
                    value={thRounds}
                    onChange={(e) => setThRounds(Math.max(2, Number(e.target.value) || 3))}
                    className="w-full px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-xl font-black text-center"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-600 block mb-1">1회 시간(분)</label>
                  <input
                    type="number"
                    min={0}
                    value={thBaseMin}
                    onChange={(e) => setThBaseMin(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-xl font-black text-center"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-600 block mb-1">회차 감소(%)</label>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    value={thPercentRed}
                    onChange={(e) => setThPercentRed(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-xl font-black text-center"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 bg-purple-50/70 border border-purple-200 rounded-2xl p-3">
                <label className="flex items-center gap-1.5 font-bold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={thShuffle}
                    onChange={(e) => setThShuffle(e.target.checked)}
                    className="accent-purple-600"
                  />
                  <span>매 회차 문항 셔플</span>
                </label>
                <label className="flex items-center gap-1.5 font-bold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={thInstallment}
                    onChange={(e) => setThInstallment(e.target.checked)}
                    className="accent-purple-600"
                  />
                  <span>5문항 할부·기억소환</span>
                </label>
              </div>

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

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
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
