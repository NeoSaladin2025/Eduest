'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  RotateCcw,
  X,
  AlertCircle,
  CheckSquare,
  Square,
  History,
  Bell,
  Trash2,
  Layers,
  Loader2,
  CheckCircle2,
} from 'lucide-react';
import { ExamPaper } from '@/app/api/test2/exam/route';
import { parseExamRoundAndBaseTitle } from './treasureTypes';

export interface ExamResetTarget {
  exam: ExamPaper;
  student: { id: string; name: string; grade?: string };
  submission: any;
}

export interface ExamResetApiResult {
  success: boolean;
  resetCount: number;
  deletedSubmissionKeys: Array<{ studentId: string; examId: string }>;
  updatedSubmissions: any[];
  updatedArchives: any[];
  updatedExams: ExamPaper[];
  clearedTempPairs: Array<{ studentId: string; examId: string }>;
  errors?: Array<{ studentId: string; examId: string; error: string }>;
}

interface CompletedRoundOption {
  key: string;
  label: string;
  score: number;
  correctCount: number;
  totalQuestions: number;
  submittedAt: string;
}

interface ExamResetModalProps {
  isOpen: boolean;
  targets: ExamResetTarget[];
  onClose: () => void;
  onSuccess: (result: ExamResetApiResult) => void;
}

function getRoundOptionKey(h: { round?: number; set_index?: number; set_round?: number }): string {
  if (typeof h.set_index === 'number' && typeof h.set_round === 'number') {
    return `s${h.set_index}_r${h.set_round}`;
  }
  return `r${Number(h.round) || 1}`;
}

function extractCompletedRounds(exam: ExamPaper, submission: any): CompletedRoundOption[] {
  const parsed = parseExamRoundAndBaseTitle(exam.title);
  const isTreasure = Boolean(exam.is_treasure_hunt || exam.treasure_config?.enabled || parsed.isTreasure);
  const isWrong = Boolean(exam.is_wrong_review || parsed.isWrong || isTreasure);
  const isTwin = Boolean(
    exam.is_twin_variant ||
      parsed.isTwin ||
      (Array.isArray(exam.questions) && exam.questions.some((q: any) => q.is_twin))
  );

  const rawHist: any[] =
    Array.isArray(submission?.round_history) && submission.round_history.length > 0
      ? submission.round_history
      : [];

  if (rawHist.length === 0) {
    return [
      {
        key: `r${Number(submission?.current_round) || 1}`,
        label: isTreasure
          ? `보물회수 ${Number(submission?.current_round) || 1}회차${isTwin ? ' (쌍둥이)' : ''}`
          : isWrong
          ? `오답 ${Number(submission?.current_round) || 1}회차${isTwin ? ' (쌍둥이)' : ''}`
          : '원본 시험',
        score: Number(submission?.score ?? 0),
        correctCount: Number(submission?.correct_count ?? 0),
        totalQuestions: Number(submission?.total_questions ?? exam.questions?.length ?? 0),
        submittedAt: submission?.submitted_at || '',
      },
    ];
  }

  return rawHist.map((h) => {
    const key = getRoundOptionKey(h);
    let label = '';
    if (typeof h.set_index === 'number' && typeof h.set_round === 'number') {
      label = `${isTreasure ? '보물회수' : '오답'} 세트${h.set_index + 1}·${h.set_round}바퀴${isTwin ? ' (쌍둥이)' : ''}`;
    } else if (!isWrong && !isTreasure) {
      label = '원본 시험';
    } else {
      const rNum = Number(h.round) || 1;
      label = `${isTreasure ? '보물회수' : '오답'} ${rNum}회차${isTwin ? ' (쌍둥이)' : ''}`;
    }

    return {
      key,
      label,
      score: Number(h.score ?? 0),
      correctCount: Number(h.correct_count ?? 0),
      totalQuestions: Number(h.total_questions ?? exam.questions?.length ?? 0),
      submittedAt: h.submitted_at || '',
    };
  });
}

export default function ExamResetModal({
  isOpen,
  targets,
  onClose,
  onSuccess,
}: ExamResetModalProps) {
  const isBulk = targets.length > 1;
  const singleTarget = targets.length === 1 ? targets[0] : null;

  const roundOptions = useMemo(() => {
    if (!singleTarget) return [];
    return extractCompletedRounds(singleTarget.exam, singleTarget.submission);
  }, [singleTarget]);

  const isMultiRoundExam = useMemo(() => {
    if (!singleTarget) return false;
    const isInstallment = Boolean(singleTarget.exam.treasure_config?.installment?.enabled);
    return isInstallment || roundOptions.length > 1;
  }, [singleTarget, roundOptions.length]);

  // 디폴트: 모든 완료 바퀴 체크!
  const [selectedRoundKeys, setSelectedRoundKeys] = useState<string[]>([]);
  // 일괄 초기화 시 개별 항목 포함 여부
  const [selectedBatchKeys, setSelectedBatchKeys] = useState<Set<string>>(new Set());

  const [enableRemindPopup, setEnableRemindPopup] = useState(false);
  const [clearTempProgress, setClearTempProgress] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    setIsSubmitting(false);
    setEnableRemindPopup(false);
    setClearTempProgress(true);
    if (singleTarget) {
      setSelectedRoundKeys(roundOptions.map((r) => r.key));
    } else {
      setSelectedBatchKeys(new Set(targets.map((t) => `${t.student.id}__${t.exam.id}`)));
    }
  }, [isOpen, singleTarget, roundOptions, targets]);

  if (!isOpen || targets.length === 0) return null;

  const toggleRoundKey = (key: string) => {
    setSelectedRoundKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const toggleBatchKey = (compositeKey: string) => {
    setSelectedBatchKeys((prev) => {
      const next = new Set(prev);
      if (next.has(compositeKey)) next.delete(compositeKey);
      else next.add(compositeKey);
      return next;
    });
  };

  const isFullRoundReset =
    !isMultiRoundExam || selectedRoundKeys.length === roundOptions.length;

  const canSubmitSingle = singleTarget
    ? isMultiRoundExam
      ? selectedRoundKeys.length > 0
      : true
    : false;
  const canSubmitBulk = isBulk && selectedBatchKeys.size > 0;

  const handleConfirmReset = async () => {
    setErrorMsg(null);
    setIsSubmitting(true);
    try {
      const payloadTargets = singleTarget
        ? [
            {
              studentId: singleTarget.student.id,
              examId: singleTarget.exam.id,
              ...(isMultiRoundExam ? { selectedRoundKeys } : {}),
            },
          ]
        : targets
            .filter((t) => selectedBatchKeys.has(`${t.student.id}__${t.exam.id}`))
            .map((t) => ({
              studentId: t.student.id,
              examId: t.exam.id,
            }));

      const res = await fetch('/api/test2/student-exams/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targets: payloadTargets,
          clearTempProgress,
          enableRemindPopup,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setErrorMsg(data.error || '시험지 초기화 처리 중 오류가 발생했습니다.');
        return;
      }
      onSuccess(data);
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || '네트워크 오류가 발생했습니다.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[65] bg-slate-900/75 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150">
      <div className="bg-white rounded-3xl w-full max-w-xl max-h-[90vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
        {/* 상단 헤더 */}
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-rose-500 text-white flex items-center justify-center shadow-md shadow-rose-200 shrink-0">
              <RotateCcw size={18} />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-black text-slate-900">
                {isBulk
                  ? `선택한 시험지 일괄 초기화 (${selectedBatchKeys.size}건)`
                  : isMultiRoundExam
                  ? '할부·다회차 시험지 선택 초기화'
                  : '시험지 초기화 (다시 풀기)'}
              </h3>
              <p className="text-xs font-semibold text-slate-500 truncate mt-0.5">
                {singleTarget
                  ? `${singleTarget.student.name}${singleTarget.student.grade ? ` (${singleTarget.student.grade})` : ''} · ${singleTarget.exam.title}`
                  : '선택된 학생/시험지 기록을 초기화하고 재응시 상태로 전환합니다'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="w-8 h-8 rounded-full bg-white border border-slate-200 hover:bg-slate-100 flex items-center justify-center text-slate-500 font-bold cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        {/* 바디 */}
        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {errorMsg && (
            <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold flex items-center gap-2">
              <AlertCircle size={15} className="shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* 단건: 현재 상태 -> 초기화 후 미리보기 */}
          {singleTarget && (
            <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2 text-xs">
              <div>
                <span className="text-[10px] font-black text-slate-400 block">현재 기록</span>
                <span className="font-black text-slate-800">
                  {singleTarget.submission.score}점 ({singleTarget.submission.correct_count}/
                  {singleTarget.submission.total_questions}문항)
                </span>
              </div>
              <span className="text-slate-400 font-black">➔</span>
              <div className="text-right">
                <span className="text-[10px] font-black text-slate-400 block">초기화 후 상태</span>
                <span
                  className={`font-black ${
                    isFullRoundReset ? 'text-violet-700' : 'text-indigo-700'
                  }`}
                >
                  {isFullRoundReset
                    ? '미응시 (대기 중)'
                    : `선택한 ${selectedRoundKeys.length}개 바퀴만 재응시 (${
                        roundOptions.length - selectedRoundKeys.length
                      }개 유지)`}
                </span>
              </div>
            </div>
          )}

          {/* 단건 + 다회차/할부: 바퀴별 선택 체크박스 (디폴트 전체 체크) */}
          {singleTarget && isMultiRoundExam && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black text-slate-700 flex items-center gap-1.5">
                  <Layers size={14} className="text-violet-600" />
                  초기화할 바퀴 선택 ({selectedRoundKeys.length}/{roundOptions.length})
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSelectedRoundKeys(roundOptions.map((r) => r.key))}
                    className="px-2 py-1 text-[10px] font-black rounded-lg bg-violet-50 hover:bg-violet-100 text-violet-700 border border-violet-200 cursor-pointer"
                  >
                    전체 선택
                  </button>
                  {roundOptions.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedRoundKeys([roundOptions[roundOptions.length - 1].key])
                      }
                      className="px-2 py-1 text-[10px] font-black rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 cursor-pointer"
                    >
                      직전 바퀴만
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedRoundKeys([])}
                    className="px-2 py-1 text-[10px] font-bold rounded-lg bg-slate-50 hover:bg-slate-100 text-slate-500 border border-slate-200 cursor-pointer"
                  >
                    선택 해제
                  </button>
                </div>
              </div>

              <div className="border border-slate-200 rounded-2xl divide-y divide-slate-100 max-h-56 overflow-y-auto">
                {roundOptions.map((opt) => {
                  const checked = selectedRoundKeys.includes(opt.key);
                  return (
                    <label
                      key={opt.key}
                      className={`flex items-center justify-between px-3.5 py-2.5 cursor-pointer transition-colors ${
                        checked ? 'bg-rose-50/50 hover:bg-rose-50' : 'bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleRoundKey(opt.key)}
                          className="w-4 h-4 accent-rose-600 rounded cursor-pointer"
                        />
                        <div className="min-w-0">
                          <span className="text-xs font-black text-slate-800 block">
                            {opt.label}
                          </span>
                          {opt.submittedAt && (
                            <span className="text-[10px] text-slate-400 font-medium">
                              응시: {new Date(opt.submittedAt).toLocaleString()}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="text-right shrink-0 ml-2">
                        <span className="text-xs font-black text-violet-700">
                          {opt.score}점
                        </span>
                        <span className="text-[10px] text-slate-500 block">
                          {opt.correctCount}/{opt.totalQuestions}개
                        </span>
                      </div>
                    </label>
                  );
                })}
              </div>
              <p className="text-[11px] text-slate-500 font-medium">
                체크된 바퀴의 기록만 정확히 지워지고, 체크 해제한 바퀴는 기존 성적이 그대로 유지됩니다.
              </p>
            </div>
          )}

          {/* 일괄 초기화 대상 목록 */}
          {isBulk && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black text-slate-700">
                  초기화 대상 목록 ({selectedBatchKeys.size}/{targets.length}건)
                </span>
                <button
                  type="button"
                  onClick={() => {
                    if (selectedBatchKeys.size === targets.length) {
                      setSelectedBatchKeys(new Set());
                    } else {
                      setSelectedBatchKeys(
                        new Set(targets.map((t) => `${t.student.id}__${t.exam.id}`))
                      );
                    }
                  }}
                  className="text-[11px] font-bold text-violet-700 hover:underline cursor-pointer"
                >
                  {selectedBatchKeys.size === targets.length ? '전체 해제' : '전체 선택'}
                </button>
              </div>
              <div className="border border-slate-200 rounded-2xl divide-y divide-slate-100 max-h-52 overflow-y-auto">
                {targets.map((t) => {
                  const key = `${t.student.id}__${t.exam.id}`;
                  const checked = selectedBatchKeys.has(key);
                  return (
                    <label
                      key={key}
                      className={`flex items-center justify-between px-3.5 py-2.5 cursor-pointer text-xs ${
                        checked ? 'bg-rose-50/40' : 'bg-white opacity-60'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleBatchKey(key)}
                          className="w-4 h-4 accent-rose-600 rounded cursor-pointer"
                        />
                        <div className="min-w-0">
                          <span className="font-black text-slate-800 block truncate">
                            {t.student.name} · {t.exam.title}
                          </span>
                          <span className="text-[10px] text-slate-400">
                            전체 초기화 (기존 기록은 히스토리에 보존)
                          </span>
                        </div>
                      </div>
                      <span className="font-black text-violet-700 shrink-0 ml-2">
                        {t.submission?.score ?? 0}점
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {/* 공통 옵션 체크박스 */}
          <div className="space-y-2 pt-1">
            <label className="flex items-center gap-2.5 p-2.5 rounded-xl bg-slate-50 border border-slate-200/80 cursor-pointer hover:bg-slate-100/70 transition-colors">
              <input
                type="checkbox"
                checked={clearTempProgress}
                onChange={(e) => setClearTempProgress(e.target.checked)}
                className="w-4 h-4 accent-violet-600 rounded cursor-pointer"
              />
              <Trash2 size={14} className="text-slate-500 shrink-0" />
              <span className="text-xs font-bold text-slate-700">
                임시저장 답안 및 풀이 시간 기록 함께 비우기
              </span>
            </label>

            <label className="flex items-center gap-2.5 p-2.5 rounded-xl bg-slate-50 border border-slate-200/80 cursor-pointer hover:bg-slate-100/70 transition-colors">
              <input
                type="checkbox"
                checked={enableRemindPopup}
                onChange={(e) => setEnableRemindPopup(e.target.checked)}
                className="w-4 h-4 accent-violet-600 rounded cursor-pointer"
              />
              <Bell size={14} className="text-amber-500 shrink-0" />
              <span className="text-xs font-bold text-slate-700">
                학생 접속 시 &apos;다시 풀기&apos; 알림 팝업 자동 띄우기
              </span>
            </label>
          </div>

          {/* 히스토리 보존 & 안전 안내 */}
          <div className="p-3.5 rounded-2xl bg-indigo-50/70 border border-indigo-200/80 text-[11px] text-indigo-900 space-y-1">
            <div className="font-black flex items-center gap-1.5">
              <History size={14} className="text-indigo-600 shrink-0" />
              <span>이전 응시 기록은 히스토리에 안전하게 보관됩니다</span>
            </div>
            <p className="text-indigo-700 font-medium leading-relaxed">
              초기화하더라도 기존 제출일시·점수·문항별 답안(몇 번을 틀렸는지 포함)은 히스토리에 누적 보관되어{' '}
              <strong>상세보기</strong>에서 언제든 다시 조회할 수 있습니다.
              {singleTarget && !singleTarget.exam.is_treasure_hunt && (
                <> 또한 이미 생성된 [보물회수] 시험지는 삭제되지 않고 유지됩니다.</>
              )}
            </p>
          </div>
        </div>

        {/* 푸터 */}
        <div className="px-6 py-4 border-t border-slate-100 bg-slate-50 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-xs font-black text-slate-600 cursor-pointer"
          >
            취소
          </button>
          <button
            type="button"
            onClick={handleConfirmReset}
            disabled={isSubmitting || (!canSubmitSingle && !canSubmitBulk)}
            className="px-5 py-2 rounded-xl bg-gradient-to-r from-rose-500 to-rose-600 hover:from-rose-600 hover:to-rose-700 text-white text-xs font-black shadow-md shadow-rose-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {isSubmitting ? (
              <>
                <Loader2 size={14} className="animate-spin" />
                <span>초기화 처리 중...</span>
              </>
            ) : (
              <>
                <RotateCcw size={14} />
                <span>
                  {isBulk
                    ? `선택한 ${selectedBatchKeys.size}건 일괄 초기화`
                    : isMultiRoundExam
                    ? isFullRoundReset
                      ? '전체 바퀴 초기화하기'
                      : `선택한 ${selectedRoundKeys.length}개 바퀴 초기화`
                    : '시험지 초기화하기'}
                </span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
