import { createClient } from "@supabase/supabase-js";
import { NextRequest, NextResponse } from "next/server";
import { requireAnyMenuPermission, requireMenuPermission } from "@/lib/teacherPermissionServer";
import {
  deleteSubmissionByIdDb,
  getExamPaperByIdDb,
  getResetArchiveByStudentAndExamDb,
  getSubmissionByStudentAndExamDb,
  upsertExamPaperDb,
  upsertResetArchiveDb,
  upsertSubmissionDb,
} from "@/lib/test2DbStore";
import {
  ResetHistoryItem,
  RoundHistoryItem,
  StudentSubmission,
} from "../route";
import { ExamPaper } from "../../exam/route";

export const dynamic = "force-dynamic";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

interface ResetTargetInput {
  studentId: string;
  examId: string;
  selectedRoundKeys?: string[];
}

function getRoundHistoryKey(h: { round?: number; set_index?: number; set_round?: number }): string {
  if (typeof h.set_index === "number" && typeof h.set_round === "number") {
    return `s${h.set_index}_r${h.set_round}`;
  }
  return `r${Number(h.round) || 1}`;
}

function buildRoundLabel(
  exam: ExamPaper | null,
  h: { round?: number; set_index?: number; set_round?: number }
): string {
  const isTreasure = Boolean(
    exam?.is_treasure_hunt ||
      exam?.treasure_config?.enabled ||
      exam?.title?.includes("보물")
  );
  const isWrong = Boolean(
    exam?.is_wrong_review || exam?.title?.includes("오답") || isTreasure
  );
  const isTwin = Boolean(
    exam?.is_twin_variant ||
      exam?.title?.includes("쌍둥이") ||
      (Array.isArray(exam?.questions) && exam.questions.some((q: any) => q.is_twin))
  );

  if (typeof h.set_index === "number" && typeof h.set_round === "number") {
    return `${isTreasure ? "보물회수" : "오답"} 세트${h.set_index + 1}·${h.set_round}바퀴${isTwin ? " (쌍둥이)" : ""}`;
  }
  if (!isWrong && !isTreasure) {
    return "원본 시험";
  }
  const rNum = Number(h.round) || 1;
  return `${isTreasure ? "보물회수" : "오답"} ${rNum}회차${isTwin ? " (쌍둥이)" : ""}`;
}

function computeWrongQuestionNumbers(
  exam: ExamPaper | null,
  answers: StudentSubmission["answers"] | undefined
): number[] {
  if (!answers || typeof answers !== "object") return [];
  const wrongNums: number[] = [];
  if (exam && Array.isArray(exam.questions)) {
    exam.questions.forEach((q, idx) => {
      const ans = answers[q.id];
      if (ans && ans.is_correct === false) {
        wrongNums.push(typeof q.question_number === "number" ? q.question_number : idx + 1);
      }
    });
  }
  return wrongNums;
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAnyMenuPermission([
      { menuId: "exammgr", required: "write" },
      { menuId: "textbookanalytics", required: "write" },
    ]);
    if (!auth.ok) return auth.response;

    const body = await req.json();
    const rawTargets: ResetTargetInput[] = Array.isArray(body.targets)
      ? body.targets
      : body.studentId && body.examId
      ? [
          {
            studentId: body.studentId,
            examId: body.examId,
            selectedRoundKeys: body.selectedRoundKeys,
          },
        ]
      : [];

    if (rawTargets.length === 0) {
      return NextResponse.json(
        { success: false, error: "초기화할 대상(studentId, examId)이 필요합니다." },
        { status: 400 }
      );
    }

    const clearTempProgress = body.clearTempProgress !== false;
    const enableRemindPopup = Boolean(body.enableRemindPopup);
    const nowIso = new Date().toISOString();

    const examCache = new Map<string, ExamPaper | null>();
    if (!auth.isSuperAdmin) {
      for (const target of rawTargets) {
        if (!target?.examId) continue;
        if (!examCache.has(target.examId)) {
          examCache.set(target.examId, await getExamPaperByIdDb(target.examId));
        }
        const targetPaper = examCache.get(target.examId);
        if (targetPaper && targetPaper.paper_category !== "worksheet") {
          const examAuth = await requireMenuPermission("exammgr", "write");
          if (!examAuth.ok) return examAuth.response;
          break;
        }
      }
    }
    const updatedExamMap = new Map<string, ExamPaper>();
    const updatedSubmissions: StudentSubmission[] = [];
    const deletedSubmissionKeys: Array<{ studentId: string; examId: string }> = [];
    const updatedArchives: StudentSubmission[] = [];
    const clearedTempPairs: Array<{ studentId: string; examId: string }> = [];
    const errors: Array<{ studentId: string; examId: string; error: string }> = [];

    for (const target of rawTargets) {
      const { studentId, examId, selectedRoundKeys } = target;
      if (!studentId || !examId) continue;

      try {
        if (!examCache.has(examId)) {
          examCache.set(examId, await getExamPaperByIdDb(examId));
        }
        const exam = examCache.get(examId) || null;
        const sub = await getSubmissionByStudentAndExamDb(studentId, examId);

        if (!sub) {
          errors.push({
            studentId,
            examId,
            error: "제출된 기록이 없어 초기화할 항목이 없습니다.",
          });
          continue;
        }

        const existingArchive = await getResetArchiveByStudentAndExamDb(studentId, examId);
        const existingResetHistory: ResetHistoryItem[] = Array.isArray(existingArchive?.round_history)
          ? ([...existingArchive!.round_history] as ResetHistoryItem[])
          : [];

        let nextAttemptNum =
          existingResetHistory.reduce(
            (maxVal, item) => Math.max(maxVal, Number(item.attempt_number) || 0),
            0
          ) + 1;

        const rawHistory: RoundHistoryItem[] =
          Array.isArray(sub.round_history) && sub.round_history.length > 0
            ? [...sub.round_history]
            : [
                {
                  round: sub.current_round || 1,
                  score: sub.score,
                  correct_count: sub.correct_count,
                  total_questions: sub.total_questions,
                  total_spent_sec: Object.values(sub.answers || {}).reduce(
                    (acc: number, a: any) => acc + (Number(a?.time_spent_sec) || 0),
                    0
                  ),
                  submitted_at: sub.submitted_at,
                  answers: sub.answers || {},
                },
              ];

        const hasExplicitSelection =
          Array.isArray(selectedRoundKeys) && selectedRoundKeys.length > 0;
        const selectedKeySet = new Set(selectedRoundKeys || []);

        const roundsToReset = hasExplicitSelection
          ? rawHistory.filter((h) => selectedKeySet.has(getRoundHistoryKey(h)))
          : rawHistory;

        if (roundsToReset.length === 0) {
          errors.push({
            studentId,
            examId,
            error: "선택된 바퀴가 없어 초기화하지 않았습니다.",
          });
          continue;
        }

        const remainingHistory = hasExplicitSelection
          ? rawHistory.filter((h) => !selectedKeySet.has(getRoundHistoryKey(h)))
          : [];
        const isFullReset = remainingHistory.length === 0;

        // 선택/전체 초기화되는 각 회차·바퀴를 히스토리에 누적 아카이빙 (답안·오답번호·제출시각 포함)
        const newlyArchived: ResetHistoryItem[] = roundsToReset.map((h) => {
          const item: ResetHistoryItem = {
            ...h,
            attempt_number: nextAttemptNum++,
            round_label: buildRoundLabel(exam, h),
            reset_at: nowIso,
            reset_scope: isFullReset ? "full" : "selective_round",
            wrong_question_numbers: computeWrongQuestionNumbers(exam, h.answers),
          };
          return item;
        });

        const mergedResetHistory = [...existingResetHistory, ...newlyArchived];
        const latestArchived = newlyArchived[newlyArchived.length - 1];

        const savedArchive = await upsertResetArchiveDb(studentId, examId, {
          exam_title: sub.exam_title || exam?.title || "",
          submitted_at: latestArchived.submitted_at || sub.submitted_at || nowIso,
          score: latestArchived.score,
          total_questions: latestArchived.total_questions,
          correct_count: latestArchived.correct_count,
          current_round: mergedResetHistory.length,
          completed_rounds: mergedResetHistory.length,
          round_history: mergedResetHistory,
          answers: {},
        });
        updatedArchives.push(savedArchive);

        if (isFullReset) {
          await deleteSubmissionByIdDb(sub.id || `${studentId}_${examId}`);
          deletedSubmissionKeys.push({ studentId, examId });
        } else {
          // 선택되지 않은 바퀴는 그대로 유지하고 루트 요약값을 남은 최신 바퀴 기준으로 재계산
          const sortedRemaining = [...remainingHistory].sort(
            (a, b) => (Number(a.round) || 1) - (Number(b.round) || 1)
          );
          const latestRemaining = sortedRemaining[sortedRemaining.length - 1];
          const updatedSub: StudentSubmission = {
            ...sub,
            submitted_at: latestRemaining.submitted_at || sub.submitted_at,
            score: latestRemaining.score,
            correct_count: latestRemaining.correct_count,
            total_questions: latestRemaining.total_questions,
            answers: latestRemaining.answers || {},
            current_round: latestRemaining.round || 1,
            completed_rounds: sortedRemaining.length,
            round_history: sortedRemaining,
          };
          await upsertSubmissionDb(updatedSub);
          updatedSubmissions.push(updatedSub);
        }

        if (clearTempProgress) {
          try {
            await supabase
              .from("student_temp_progress")
              .delete()
              .eq("id", `${examId}_${studentId}`);
            clearedTempPairs.push({ studentId, examId });
          } catch (tempErr) {
            console.warn("Failed to clear temp progress on reset:", tempErr);
          }
        }

        // 실시간 감독 상태가 해당 시험지 진행 중으로 남아있다면 정리
        try {
          await supabase
            .from("student_proctor_states")
            .delete()
            .eq("student_id", studentId)
            .eq("exam_id", examId);
        } catch {
          // ignore
        }

        // 재응시 알림 팝업 예약 옵션
        if (enableRemindPopup && exam && !exam.remind_popup) {
          const updatedExam: ExamPaper = {
            ...exam,
            remind_popup: true,
            updated_at: nowIso,
          };
          await upsertExamPaperDb(updatedExam);
          examCache.set(examId, updatedExam);
          updatedExamMap.set(examId, updatedExam);
        }
      } catch (err: any) {
        console.error(`Reset error for ${studentId}/${examId}:`, err);
        errors.push({
          studentId,
          examId,
          error: err?.message || "초기화 중 오류가 발생했습니다.",
        });
      }
    }

    if (
      deletedSubmissionKeys.length === 0 &&
      updatedSubmissions.length === 0 &&
      errors.length > 0
    ) {
      return NextResponse.json(
        {
          success: false,
          error: errors[0]?.error || "초기화에 실패했습니다.",
          errors,
        },
        { status: 400 }
      );
    }

    return NextResponse.json({
      success: true,
      resetCount: deletedSubmissionKeys.length + updatedSubmissions.length,
      deletedSubmissionKeys,
      updatedSubmissions,
      updatedArchives,
      updatedExams: Array.from(updatedExamMap.values()),
      clearedTempPairs,
      errors,
    });
  } catch (error: any) {
    console.error("Student exam reset API error:", error);
    return NextResponse.json(
      { success: false, error: error?.message || "서버 오류가 발생했습니다." },
      { status: 500 }
    );
  }
}
