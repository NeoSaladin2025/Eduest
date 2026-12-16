import { createClient } from "@supabase/supabase-js";
import { NextRequest, NextResponse } from "next/server";
import { ExamPaper } from "../exam/route";
import { areMathAnswersEquivalent } from "@/lib/mathFormulaUtils";
import { canStudentAccessExam } from "@/lib/personalExamLock";
import { requireAnyMenuPermission, requireMenuPermission } from "@/lib/teacherPermissionServer";
import {
  getAllResetArchiveSummariesDb,
  getAllSubmissionSummariesDb,
  getAllSubmissionsDb,
  getExamPaperByIdDb,
  getExamPapersByStudentDb,
  getResetArchiveByStudentAndExamDb,
  getResetArchivesByExamDb,
  getResetArchivesByStudentDb,
  getSubmissionByStudentAndExamDb,
  getSubmissionsByExamDb,
  getSubmissionsByStudentDb,
  upsertSubmissionDb,
} from "@/lib/test2DbStore";
import {
  getInstallmentActiveQuestions,
  getInstallmentGlobalRound,
} from "@/app/teacher/exammgr/treasureTypes";
import {
  recordSolveEventsToLedgerDb,
  type QuestionSolveEvent,
} from "@/lib/studentQuestionLedger";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

const EXAMS_RECORD_DRIVE_ID = "test2_exam_papers_data";
const SUBMISSIONS_RECORD_DRIVE_ID = "test2_student_submissions_data";

export interface RoundHistoryItem {
  round: number;
  set_index?: number;
  set_round?: number;
  recalled_question_ids?: string[];
  score: number;
  correct_count: number;
  total_questions: number;
  total_spent_sec: number;
  submitted_at: string;
  answers: StudentSubmission["answers"];
}

export interface ResetHistoryItem extends RoundHistoryItem {
  attempt_number: number;
  round_label: string;
  reset_at: string;
  reset_scope: 'full' | 'selective_round';
  wrong_question_numbers?: number[];
}

export interface StudentSubmission {
  id: string; // `${studentId}_${examId}`
  student_id: string;
  exam_id: string;
  exam_title: string;
  submitted_at: string;
  score: number;
  total_questions: number;
  correct_count: number;
  has_pending_review?: boolean;
  pending_count?: number;
  submitted_by?: string;
  current_round?: number;
  completed_rounds?: number;
  round_history?: RoundHistoryItem[];
  is_reset_archive?: boolean;
  original_exam_id?: string;
  answers: {
    [questionId: string]: {
      user_answer: string;
      is_correct: boolean | null;
      correct_answer: string;
      raw_answer: string;
      solution_drive_id: string;
      time_spent_sec?: number;
      proof_image_drive_id?: string;
      proof_image_url?: string;
      is_descriptive?: boolean;
      question_type?: 'MULTIPLE' | 'SHORT' | 'DESCRIPTIVE';
      sub_questions?: Array<{ label: string; answer?: string }>;
      sub_answers?: Record<string, string>;
      sub_results?: Record<string, boolean>;
      is_direct_paper?: boolean;
      is_photo_submission?: boolean;
      grading_status?: 'graded' | 'pending' | 'reviewed';
      show_solution?: boolean;
      reviewed_at?: string;
      is_manual_grading?: boolean;
      graded_by?: string;
    };
  };
  proof_images?: Array<{
    question_id?: string;
    question_number?: number;
    drive_id: string;
    url?: string;
    file_name?: string;
  }>;
}

// 원형 숫자 및 선분/변 기호 등 정규화
function cleanAnswerString(str: string): string {
  if (!str) return "";
  const circledMap: Record<string, string> = {
    '①': '1', '②': '2', '③': '3', '④': '4', '⑤': '5',
    '❶': '1', '❷': '2', '❸': '3', '❹': '4', '❺': '5',
  };
  return str
    .replace(/[①②③④⑤❶❷❸❹❺]/g, (m) => circledMap[m] || m)
    .replace(/\u0305/g, "") // 🌟 결합 윗줄(선분 기호) 제거하여 동일 취급
    .replace(/[―—‾¯]/g, "") // 🌟 대시/오버라인 기호 제거
    .replace(/([a-zA-Z])-(?=[^0-9]|$)/g, "$1") // 🌟 알파벳 뒤 하이픈 제거
    .replace(/\s+/g, "")
    .toLowerCase();
}

// 스마트 단위 및 부가 기호 제거 (주관식/소문항 채점 보정)
function stripUnitsAndExtras(str: string): string {
  if (!str) return "";
  const circledMap: Record<string, string> = {
    '①': '1', '②': '2', '③': '3', '④': '4', '⑤': '5',
    '❶': '1', '❷': '2', '❸': '3', '❹': '4', '❺': '5',
  };

  let s = str
    .replace(/[①②③④⑤❶❷❸❹❺]/g, (m) => circledMap[m] || m)
    .replace(/\u0305/g, "") // 🌟 결합 윗줄(선분 기호) 제거
    .replace(/[―—‾¯]/g, "") // 🌟 대시/오버라인 기호 제거
    .replace(/([a-zA-Z])-(?=[^0-9]|$)/g, "$1") // 🌟 알파벳 뒤 하이픈 제거
    .replace(/\s+/g, "")
    .toLowerCase()
    .replace(/²/g, "2")
    .replace(/³/g, "3")
    .replace(/,/g, "") // 천 단위 콤마 제거
    // 🌟 대응변, 대응각, 대응점 접두사 제거
    .replace(/^(?:대응변|대응각|대응점)\s*[:：]?\s*/i, "")
    // 🌟 선분, 변 키워드 제거 (예: 선분AB -> ab, 변AB -> ab)
    .replace(/(?:선분|변)\s*/g, "")
    // 미지수 접두사 제거 (예: x=12, y=-3, a=5)
    .replace(/^[a-z]\s*=\s*/i, "")
    // 소문항 라벨 접두사 제거 (예: (1)4 -> 4)
    .replace(/^(?:\([1-9]\)|[1-9]\)|\[[1-9]\]|[①-⑤])\s*/, "")
    // 괄호로 둘러싸인 단위 제거 (예: 12(cm) -> 12)
    .replace(/\((?:cm[23]?|mm[23]?|m[23]?|km[23]?|kg|mg|g|ml|l|°|도|개|명|원|초|분)\)$/i, "");

  // 단위 접미사 제거 (한국어 및 영문 물리/수학 단위)
  const unitSuffixRegex = /(?:cm[23]?|mm[23]?|km[23]?|m[23]?|kg|mg|g|ml|l|°|도|개|명|원|자루|권|마리|대|점|번|초|분|시간|s|sec|min|hr|h|%|퍼센트|배)$/i;
  s = s.replace(unitSuffixRegex, "");

  return s.trim();
}

// 정답 비교 판정 (단위 무관 및 주관식 스마트 매칭 지원)
function checkAnswerMatch(
  userAns: string,
  correctAns: string,
  rawAns: string,
  isMultipleChoice: boolean = false
): boolean {
  const cUser = cleanAnswerString(userAns);
  const cCorrect = cleanAnswerString(correctAns);
  const cRaw = cleanAnswerString(rawAns);

  if (!cUser || cUser === "모름" || cUser === "unknown") return false;

  // 1. 객관식(1~5) 정답이 이미 단일 번호인 경우 raw_answer(예: 원래 단답 "16", "4")와 오매칭되지 않도록 정답 번호만 비교
  if (isMultipleChoice) {
    const cleanNum = cCorrect.match(/^([1-5])(?:\s*번)?$/);
    if (cleanNum) {
      return cleanNum[1] === cUser;
    }
    const rawNumMatch = cRaw.match(/^([1-5])/);
    if (rawNumMatch && rawNumMatch[1] === cUser) return true;
    return cUser === cCorrect || cUser === cRaw;
  }

  // 2. 공백 제거 후 완전 일치
  if (cUser === cCorrect || cUser === cRaw) return true;

  // 3. 스마트 단위 제거 후 핵심 값 비교 (단답형 & 소문항 핵심)
  const strippedUser = stripUnitsAndExtras(userAns);
  const strippedCorrect = stripUnitsAndExtras(correctAns);
  const strippedRaw = stripUnitsAndExtras(rawAns);

  if (strippedUser && (strippedUser === strippedCorrect || (strippedRaw && strippedUser === strippedRaw))) {
    return true;
  }

  // 3-1. 단답형 수식 동치 판정 (인수 순서 교환, 분수/루트/거듭제곱 표기 차이 등)
  if (
    areMathAnswersEquivalent(userAns, correctAns) ||
    (rawAns && areMathAnswersEquivalent(userAns, rawAns)) ||
    (strippedUser && strippedCorrect && areMathAnswersEquivalent(strippedUser, strippedCorrect))
  ) {
    return true;
  }

  return false;
}

// GET: 학생에게 배정된 시험지 목록 & 응시 상태 (및 관리자 부분 조회 모드)
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const mode = searchParams.get("mode");
    const studentId = searchParams.get("studentId");
    const examId = searchParams.get("examId");

    if (mode === "all_submission_summaries") {
      const [submissions, resetArchives] = await Promise.all([
        getAllSubmissionSummariesDb(),
        getAllResetArchiveSummariesDb(),
      ]);
      return NextResponse.json({ success: true, submissions, resetArchives });
    }

    if (mode === "reset_history") {
      if (studentId && examId) {
        const archive = await getResetArchiveByStudentAndExamDb(studentId, examId);
        return NextResponse.json({ success: true, archive });
      }
      if (studentId) {
        const archives = await getResetArchivesByStudentDb(studentId);
        return NextResponse.json({ success: true, archives });
      }
      if (examId) {
        const archives = await getResetArchivesByExamDb(examId);
        return NextResponse.json({ success: true, archives });
      }
      return NextResponse.json({ success: false, error: "studentId 또는 examId가 필요합니다." }, { status: 400 });
    }

    if (mode === "submission_detail") {
      if (!studentId || !examId) {
        return NextResponse.json({ success: false, error: "studentId와 examId가 필요합니다." }, { status: 400 });
      }
      const submission = await getSubmissionByStudentAndExamDb(studentId, examId);
      return NextResponse.json({ success: true, submission });
    }

    if (mode === "all_submissions") {
      const submissions = await getAllSubmissionsDb();
      return NextResponse.json({ success: true, submissions });
    }

    if (mode === "submissions") {
      if (examId) {
        const [submissions, resetArchives] = await Promise.all([
          getSubmissionsByExamDb(examId),
          getResetArchivesByExamDb(examId),
        ]);
        return NextResponse.json({ success: true, submissions, resetArchives });
      }
      if (studentId) {
        const [submissions, resetArchives] = await Promise.all([
          getSubmissionsByStudentDb(studentId),
          getResetArchivesByStudentDb(studentId),
        ]);
        return NextResponse.json({ success: true, submissions, resetArchives });
      }
      return NextResponse.json({ success: false, error: "studentId 또는 examId가 필요합니다." }, { status: 400 });
    }

    if (mode === "teacher_student_bundle") {
      if (!studentId) {
        return NextResponse.json({ success: false, error: "studentId가 필요합니다." }, { status: 400 });
      }
      const [exams, submissions, resetArchives] = await Promise.all([
        getExamPapersByStudentDb(studentId),
        getSubmissionsByStudentDb(studentId),
        getResetArchivesByStudentDb(studentId),
      ]);
      return NextResponse.json({ success: true, exams, submissions, resetArchives });
    }

    if (!studentId) {
      return NextResponse.json({ success: false, error: "studentId가 필요합니다." }, { status: 400 });
    }

    // 특정 시험지 1개 요청인 경우 (단건 2행만 조회 -> 초경량)
    if (examId) {
      const [exam, submission] = await Promise.all([
        getExamPaperByIdDb(examId),
        getSubmissionByStudentAndExamDb(studentId, examId),
      ]);
      if (!exam || !canStudentAccessExam(exam, studentId)) {
        return NextResponse.json(
          { success: false, error: "배정된 시험지를 찾을 수 없습니다." },
          { status: 404 }
        );
      }

      const isSubmitted = !!submission;

      // 제출 전에는 보안을 위해 정답(answer)을 클라이언트에 노출하지 않음
      const sanitizeQuestionItem = (q: any) => {
        const studentAns = submission?.answers?.[q.id];
        // 서술형이고 채점 대기 중인데 show_solution이 허용되지 않은 경우 정답/해설 숨김
        const isDescriptivePending = q.is_descriptive && studentAns?.grading_status === 'pending';
        const canShowSolution = isSubmitted && (!isDescriptivePending || studentAns?.show_solution === true);
        const qType = q.question_type || (q.is_descriptive ? 'DESCRIPTIVE' : (/^[1-5]$/.test(String(q.answer).trim()) ? 'MULTIPLE' : 'SHORT'));

        return {
          id: q.id,
          drive_id: q.drive_id,
          name: q.name,
          folder_name: q.folder_name ?? null,
          question_number: typeof q.question_number === 'number' ? q.question_number : null,
          display_name: q.display_name ?? null,
          image_url: q.image_url,
          question_html: q.question_html,
          is_twin: q.is_twin,
          twin_round: q.twin_round,
          parent_question_id: q.parent_question_id,
          points: q.points,
          is_descriptive: qType === 'DESCRIPTIVE' || !!q.is_descriptive,
          question_type: qType,
          choices: Array.isArray(q.choices) && q.choices.length > 0 ? q.choices : undefined,
          sub_questions: q.sub_questions ? q.sub_questions.map((sq: any) => ({
            label: sq.label,
            answer: canShowSolution ? sq.answer : undefined,
          })) : undefined,
          original_short_answer: canShowSolution ? q.original_short_answer : undefined,
          answer: canShowSolution ? q.answer : undefined,
          raw_answer: canShowSolution ? q.raw_answer : undefined,
          solution_drive_id: canShowSolution ? q.solution_drive_id : undefined,
        };
      };

      const sanitizedQuestions = exam.questions.map(sanitizeQuestionItem);

      let sanitizedExam: any = {
        ...exam,
        questions: sanitizedQuestions,
      };

      if (exam.treasure_config?.installment?.recall_variant_questions) {
        const sanitizedVariants: Record<string, any> = {};
        Object.entries(exam.treasure_config.installment.recall_variant_questions).forEach(([k, vq]) => {
          if (vq) sanitizedVariants[k] = sanitizeQuestionItem(vq);
        });
        sanitizedExam = {
          ...sanitizedExam,
          treasure_config: {
            ...exam.treasure_config,
            installment: {
              ...exam.treasure_config.installment,
              recall_variant_questions: sanitizedVariants,
            },
          },
        };
      }

      return NextResponse.json({
        success: true,
        exam: sanitizedExam,
        submission,
        is_submitted: isSubmitted,
      });
    }

    // 전체 배정 시험지 목록 요약 반환 (본인 배정 시험지 및 본인 제출만 조회)
    const [rawAssignedExams, studentSubmissions] = await Promise.all([
      getExamPapersByStudentDb(studentId),
      getSubmissionsByStudentDb(studentId),
    ]);
    const assignedExams = rawAssignedExams.filter((e) => canStudentAccessExam(e, studentId));
    const submissionsMap = new Map<string, StudentSubmission>();
    studentSubmissions.forEach((s) => submissionsMap.set(s.exam_id, s));

    const examList = assignedExams.map((e) => {
      const sub = submissionsMap.get(e.id);
      return {
        id: e.id,
        title: e.title,
        grade: e.grade,
        duration_min: e.duration_min,
        question_count: e.questions.length,
        created_at: e.created_at,
        is_wrong_review: e.is_wrong_review,
        remind_popup: e.remind_popup,
        is_special: e.is_special,
        require_proof_image: e.require_proof_image,
        enable_lockdown: e.enable_lockdown,
        student_overrides: e.student_overrides,
        is_treasure_hunt: (e as any).is_treasure_hunt,
        paper_category: (e as any).paper_category || 'test',
        treasure_config: (e as any).treasure_config,
        base_exam_title: (e as any).base_exam_title,
        wrong_round: (e as any).wrong_round,
        is_twin_variant: (e as any).is_twin_variant,
        is_submitted: !!sub,
        submission: sub
          ? {
              submitted_at: sub.submitted_at,
              score: sub.score,
              correct_count: sub.correct_count,
              total_questions: sub.total_questions,
              has_pending_review: !!sub.has_pending_review,
              pending_count: sub.pending_count || 0,
              proof_images: sub.proof_images,
              current_round: sub.current_round || 1,
              completed_rounds: sub.completed_rounds || 1,
              round_history: (sub as any).round_history || [],
            }
          : null,
      };
    });

    return NextResponse.json({ success: true, exams: examList });
  } catch (error: any) {
    console.error("Student exams GET error:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

// POST: 학생 답안 제출 및 자동 채점
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { studentId, examId, answers, questionTimes, proofImages, teacherGrading, submittedBy, currentRound, round, setIndex, setRound } = body; // answers: { [qId]: user_answer }, questionTimes: { [qId]: seconds }, proofImages: { [qId]: { drive_id, url } }

    // 선생님 일괄 채점/강제 제출 요청일 때는 exammgr 쓰기 권한 검증 (학생 자체 응시 제출은 그대로 통과)
    if (teacherGrading || submittedBy === "teacher") {
      const auth = await requireMenuPermission("exammgr", "write");
      if (!auth.ok) return auth.response;
    }
    const rawRound = typeof currentRound === 'number' && currentRound > 0
      ? currentRound
      : (typeof round === 'number' && round > 0 ? round : 1);

    if (!studentId || !examId) {
      return NextResponse.json(
        { success: false, error: "studentId와 examId가 필요합니다." },
        { status: 400 }
      );
    }

    const exam = await getExamPaperByIdDb(examId);

    if (!exam) {
      return NextResponse.json({ success: false, error: "시험지를 찾을 수 없습니다." }, { status: 404 });
    }

    // 🧩 할부·누적 보물회수 활성 시 현재 (setIndex, setRound)에 출제된 문항들만 채점 대상으로 추출
    const installmentCfg = exam.treasure_config?.installment;
    const isInstallmentSubmission = Boolean(
      installmentCfg?.enabled &&
      Array.isArray(installmentCfg.sets) &&
      installmentCfg.sets.length > 0 &&
      typeof setIndex === 'number' &&
      typeof setRound === 'number'
    );

    const activeResolution = isInstallmentSubmission && installmentCfg
      ? getInstallmentActiveQuestions(exam.questions, installmentCfg, setIndex, setRound)
      : { questions: exam.questions, recallQuestionIds: new Set<string>(), recallOriginSetMap: {} };

    const questionsToGrade = activeResolution.questions;
    const targetRound = isInstallmentSubmission && installmentCfg
      ? getInstallmentGlobalRound(installmentCfg.sets, setIndex, setRound)
      : rawRound;

    // 채점 진행
    let correctCount = 0;
    let pendingCount = 0;
    const gradedAnswers: StudentSubmission["answers"] = {};
    const collectedProofImages: StudentSubmission["proof_images"] = [];

    questionsToGrade.forEach((q, idx) => {
      const rawUserAns = answers?.[q.id];
      let userAns = typeof rawUserAns === 'string' ? rawUserAns.trim() : (rawUserAns ? JSON.stringify(rawUserAns) : "");
      const isDirectPaper = userAns === '__DIRECT_PAPER__' || (typeof rawUserAns === 'object' && rawUserAns?.is_direct_paper);
      const isDescriptive = q.question_type === 'DESCRIPTIVE' || !!q.is_descriptive;
      const subQuestions = q.sub_questions;

      let isCorrect: boolean | null = false;
      let gradingStatus: 'graded' | 'pending' | 'reviewed' = 'graded';
      let subAnswers: Record<string, string> | undefined = undefined;
      let subResults: Record<string, boolean> | undefined = undefined;
      let isManualGrading = false;
      let gradedByRole: string | undefined = undefined;

      // 🌟 선생님 직접 O/X 채점 모드 처리
      if (teacherGrading && typeof teacherGrading === 'object' && q.id in teacherGrading) {
        const teacherCorr = Boolean(teacherGrading[q.id]);
        isCorrect = teacherCorr;
        gradingStatus = 'graded';
        isManualGrading = true;
        gradedByRole = 'teacher';

        // 🌟 틀렸다고 채점한 경우, 만약 기존 답안이 정답과 같거나 비어있으면 '(선생님 오답 채점)'으로 확정
        if (!teacherCorr) {
          if (!rawUserAns || rawUserAns === q.answer) {
            userAns = '(선생님 오답 채점)';
          } else {
            userAns = rawUserAns;
          }
        } else {
          userAns = rawUserAns || q.answer || '정답';
        }

        if (teacherCorr) correctCount++;
      } else if (isDescriptive) {
        // 서술형: 즉시 오답으로 확정하지 않고 선생님 채점 대기(pending)로 설정
        isCorrect = null;
        gradingStatus = 'pending';
        pendingCount++;
        if (isDirectPaper) {
          userAns = '종이 직접 제출';
        }
      } else if (subQuestions && subQuestions.length >= 2) {
        // 소문항이 2개 이상 있는 경우
        let parsedSub: Record<string, string> = {};
        if (typeof rawUserAns === 'object' && rawUserAns !== null) {
          parsedSub = rawUserAns;
        } else {
          try {
            parsedSub = JSON.parse(rawUserAns);
          } catch {
            parsedSub = {};
          }
        }
        subAnswers = parsedSub;
        subResults = {};

        let allMatched = true;
        subQuestions.forEach((sq) => {
          const studentSubVal = parsedSub[sq.label] || '';
          // 소문항은 단답형이므로 isMultipleChoice = false
          const matched = checkAnswerMatch(studentSubVal, sq.answer, sq.answer, false);
          subResults![sq.label] = matched;
          if (!matched) {
            allMatched = false;
          }
        });

        // 사용자 규칙: 부분점수 없음. 모든 소문항 일치 시에만 정답 인정
        isCorrect = allMatched;
        gradingStatus = 'graded';
        if (allMatched) correctCount++;
      } else {
        // 일반 단답/객관식
        const isMultiple = q.question_type === 'MULTIPLE' || (/^[1-5]$/.test(cleanAnswerString(q.answer)) && (!subQuestions || subQuestions.length === 0));
        const matched = checkAnswerMatch(userAns, q.answer, q.raw_answer, isMultiple);
        isCorrect = matched;
        gradingStatus = 'graded';
        if (matched) correctCount++;
      }

      const pImg = proofImages?.[q.id];
      if (pImg) {
        collectedProofImages.push({
          question_id: q.id,
          question_number: idx + 1,
          drive_id: pImg.drive_id || pImg.fileId,
          url: pImg.remote_url || pImg.url,
          file_name: pImg.file_name || pImg.fileName,
        });
      }

      gradedAnswers[q.id] = {
        user_answer: userAns,
        is_correct: isCorrect,
        correct_answer: q.answer,
        raw_answer: q.raw_answer,
        solution_drive_id: q.solution_drive_id,
        time_spent_sec: questionTimes?.[q.id] ? Number(questionTimes[q.id]) : 0,
        proof_image_drive_id: pImg?.drive_id || pImg?.fileId,
        proof_image_url: pImg?.remote_url || pImg?.url,
        is_descriptive: isDescriptive,
        question_type: q.question_type || (isDescriptive ? 'DESCRIPTIVE' : (/^[1-5]$/.test(q.answer) ? 'MULTIPLE' : 'SHORT')),
        sub_questions: subQuestions,
        sub_answers: subAnswers,
        sub_results: subResults,
        is_direct_paper: isDirectPaper,
        is_photo_submission: userAns === '__PHOTO_SUBMISSION__',
        grading_status: gradingStatus,
        is_manual_grading: isManualGrading,
        graded_by: gradedByRole,
        show_solution: !isDescriptive, // 일반 문제는 기본 공개, 서술형은 선생님 승인 시 공개
      };
    });

    const totalQuestions = questionsToGrade.length;
    // 🌟 문항별 배점(points) 기반 실시간 총점 및 획득 점수 계산
    let earnedPoints10 = 0;
    let totalExamPoints10 = 0;
    questionsToGrade.forEach((q) => {
      const qPoint = typeof q.points === 'number' && q.points > 0
        ? q.points
        : (totalQuestions > 0 ? 100 / totalQuestions : 0);
      const qPoint10 = Math.round(qPoint * 10);
      totalExamPoints10 += qPoint10;
      const gAns = gradedAnswers[q.id];
      if (gAns && gAns.is_correct === true) {
        earnedPoints10 += qPoint10;
      }
    });

    const calculatedScore = totalExamPoints10 > 0
      ? Math.round((earnedPoints10 / totalExamPoints10) * 1000) / 10
      : (totalQuestions > 0 ? Math.round((correctCount / totalQuestions) * 100) : 0);
    const score = Number.isInteger(calculatedScore) ? calculatedScore : Number(calculatedScore.toFixed(1));

    // 회차별 총 풀이시간(초) 합산
    let roundSpentSec = 0;
    if (questionTimes && typeof questionTimes === 'object') {
      roundSpentSec = Object.values(questionTimes).reduce((acc: number, t: any) => acc + (Number(t) || 0), 0);
    } else {
      roundSpentSec = Object.values(gradedAnswers).reduce((acc: number, a: any) => acc + (Number(a?.time_spent_sec) || 0), 0);
    }

    const prevSub = await getSubmissionByStudentAndExamDb(studentId, examId);

    // 🌟 [보물회수 회차 히스토리 누적 보존]
    let history: RoundHistoryItem[] = Array.isArray(prevSub?.round_history)
      ? [...prevSub.round_history]
      : [];

    // 만약 이전 기록이 존재하지만 history가 비어있었다면 이전 기록을 1회차로 자동 등록
    if (prevSub && history.length === 0) {
      history.push({
        round: prevSub.current_round || 1,
        score: prevSub.score,
        correct_count: prevSub.correct_count,
        total_questions: prevSub.total_questions,
        total_spent_sec: Object.values(prevSub.answers || {}).reduce((acc: number, a: any) => acc + (Number(a?.time_spent_sec) || 0), 0),
        submitted_at: prevSub.submitted_at,
        answers: prevSub.answers,
      });
    }

    // 이번 회차 기록 생성
    const thisRoundHistoryItem: RoundHistoryItem = {
      round: targetRound,
      ...(isInstallmentSubmission
        ? {
            set_index: setIndex,
            set_round: setRound,
            recalled_question_ids: Array.from(activeResolution.recallQuestionIds),
          }
        : {}),
      score,
      correct_count: correctCount,
      total_questions: totalQuestions,
      total_spent_sec: roundSpentSec,
      submitted_at: new Date().toISOString(),
      answers: gradedAnswers,
    };

    // 동일 회차(할부 모드 시 동일 세트+바퀴) 재응시 시 해당 회차 업데이트, 아니면 추가
    const existingHistIdx = isInstallmentSubmission
      ? history.findIndex((h) => h.set_index === setIndex && h.set_round === setRound)
      : history.findIndex((h) => h.round === targetRound);
    if (existingHistIdx !== -1) {
      history[existingHistIdx] = thisRoundHistoryItem;
    } else {
      history.push(thisRoundHistoryItem);
    }
    history.sort((a, b) => a.round - b.round);

    const prevCompleted = prevSub?.completed_rounds || (prevSub ? 1 : 0);
    const completedRounds = isInstallmentSubmission
      ? history.length
      : Math.max(prevCompleted, targetRound);

    const newSubmission: StudentSubmission = {
      id: `${studentId}_${examId}`,
      student_id: studentId,
      exam_id: examId,
      exam_title: exam.title,
      submitted_at: new Date().toISOString(),
      score,
      total_questions: totalQuestions,
      correct_count: correctCount,
      answers: gradedAnswers,
      has_pending_review: pendingCount > 0,
      pending_count: pendingCount,
      proof_images: collectedProofImages,
      submitted_by: submittedBy || 'student',
      current_round: targetRound,
      completed_rounds: completedRounds,
      round_history: history,
    };

    await upsertSubmissionDb(newSubmission);

    // 통합 문항 정·오답 원장 실시간 누적 (테스트 DB / 학습지 공용)
    try {
      const roundTag = isInstallmentSubmission
        ? `s${setIndex}r${setRound}`
        : `r${targetRound}`;
      const ledgerSource = exam.paper_category === 'worksheet' ? 'worksheet' : 'test';
      const solvedAtIso = newSubmission.submitted_at;
      const ledgerEvents: QuestionSolveEvent[] = [];

      for (const [qId, ans] of Object.entries(gradedAnswers)) {
        if (ans.is_correct !== true && ans.is_correct !== false) continue;
        const driveId = ans.solution_drive_id;
        if (!driveId) continue;
        ledgerEvents.push({
          event_id: `sub_${examId}_${roundTag}_${qId}`,
          source: ledgerSource,
          source_title: exam.title,
          drive_id: driveId,
          canonical_key: driveId,
          is_correct: ans.is_correct === true,
          solved_at: solvedAtIso,
        });
      }
      if (ledgerEvents.length > 0) {
        await recordSolveEventsToLedgerDb(studentId, ledgerEvents);
      }
    } catch (ledgerErr) {
      console.warn("Failed to record solve events to ledger:", ledgerErr);
    }

    // 학생 상태 DB 동기화: 시험 완료 상태로 변경
    try {
      await supabase
        .from("students")
        .update({
          test_status: "FINISHED",
          test_remaining_sec: 0,
          updated_at: new Date().toISOString(),
        })
        .eq("id", studentId);
    } catch (e) {
      console.warn("Failed to update student test_status in DB:", e);
    }

    // 🌟 채점 완료 시점에는 정답과 해설(solution_drive_id)이 모두 포함된 완전한 시험지 객체를 함께 반환 (나갈 필요 없이 즉시 해설 활성화!)
    return NextResponse.json({
      success: true,
      submission: newSubmission,
      exam: exam,
      message: "시험 답안이 제출 및 채점되었습니다.",
    });
  } catch (error: any) {
    console.error("Student exam submission error:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

// PATCH: 선생님의 문항별 채점 결과 수동 수정 (맞음/틀림 토글 및 점수 실시간 재계산, 할부/다회차 round_history 완벽 지원)
export async function PATCH(req: NextRequest) {
  try {
    const auth = await requireAnyMenuPermission([
      { menuId: "exammgr", required: "write" },
      { menuId: "textbookanalytics", required: "write" },
    ]);
    if (!auth.ok) return auth.response;

    const body = await req.json();
    const { studentId, examId, questionId, isCorrect, setIndex, setRound, round } = body;

    if (!studentId || !examId || !questionId || typeof isCorrect !== "boolean") {
      return NextResponse.json(
        { success: false, error: "studentId, examId, questionId, isCorrect(boolean)가 필요합니다." },
        { status: 400 }
      );
    }

    if (!auth.isSuperAdmin) {
      const targetPaper = await getExamPaperByIdDb(examId);
      if (targetPaper && targetPaper.paper_category !== "worksheet") {
        const examAuth = await requireMenuPermission("exammgr", "write");
        if (!examAuth.ok) return examAuth.response;
      }
    }

    const submission = await getSubmissionByStudentAndExamDb(studentId, examId);

    if (!submission) {
      return NextResponse.json(
        { success: false, error: "해당 학생의 시험 제출 기록을 찾을 수 없습니다." },
        { status: 404 }
      );
    }
    const hasSetCoords = typeof setIndex === "number" && typeof setRound === "number";
    const hasRoundParam = typeof round === "number" && round > 0;
    const history = Array.isArray(submission.round_history) ? [...submission.round_history] : [];

    // 1. 수정 대상 round_history 인덱스 탐색
    let targetHistIdx = -1;
    if (history.length > 0) {
      if (hasSetCoords) {
        targetHistIdx = history.findIndex(
          (h) => h.set_index === setIndex && h.set_round === setRound
        );
      } else if (hasRoundParam) {
        targetHistIdx = history.findIndex((h) => h.round === round);
      } else {
        targetHistIdx = history.findIndex(
          (h) => h.round === submission.current_round && h.answers?.[questionId]
        );
        if (targetHistIdx === -1) {
          for (let i = history.length - 1; i >= 0; i--) {
            if (history[i].answers?.[questionId]) {
              targetHistIdx = i;
              break;
            }
          }
        }
      }
    }

    const canUpdateRoot =
      !hasSetCoords && !hasRoundParam
        ? Boolean(submission.answers?.[questionId])
        : targetHistIdx === -1
        ? Boolean(submission.answers?.[questionId])
        : history[targetHistIdx]?.round === submission.current_round &&
          Boolean(submission.answers?.[questionId]);

    const canUpdateHist =
      targetHistIdx !== -1 && Boolean(history[targetHistIdx]?.answers?.[questionId]);

    if (!canUpdateRoot && !canUpdateHist) {
      return NextResponse.json(
        { success: false, error: "해당 문항의 답안 기록을 찾을 수 없습니다." },
        { status: 404 }
      );
    }

    const computeUpdatedStats = (ansMap: StudentSubmission["answers"], fallbackTotal: number) => {
      let newCorrectCount = 0;
      let remainingPending = 0;
      const entries = Object.values(ansMap || {});
      entries.forEach((ans) => {
        if (ans?.is_correct === true) newCorrectCount++;
        if (ans?.grading_status === "pending") remainingPending++;
      });
      const totalQuestions = fallbackTotal || entries.length;
      const rawScore = totalQuestions > 0 ? Math.round((newCorrectCount / totalQuestions) * 1000) / 10 : 0;
      const score = Number.isInteger(rawScore) ? rawScore : Number(rawScore.toFixed(1));
      return { newCorrectCount, remainingPending, score };
    };

    const nowIso = new Date().toISOString();

    if (canUpdateHist) {
      const targetHist = { ...history[targetHistIdx] };
      const updatedHistAnswers = {
        ...targetHist.answers,
        [questionId]: {
          ...targetHist.answers[questionId],
          is_correct: isCorrect,
          grading_status: "reviewed" as const,
          reviewed_at: nowIso,
        },
      };
      const histStats = computeUpdatedStats(updatedHistAnswers, targetHist.total_questions);
      targetHist.answers = updatedHistAnswers;
      targetHist.correct_count = histStats.newCorrectCount;
      targetHist.score = histStats.score;
      history[targetHistIdx] = targetHist;
      submission.round_history = history;
    }

    if (canUpdateRoot && submission.answers) {
      submission.answers[questionId] = {
        ...submission.answers[questionId],
        is_correct: isCorrect,
        grading_status: "reviewed",
        reviewed_at: nowIso,
      };
      const rootStats = computeUpdatedStats(submission.answers, submission.total_questions);
      submission.correct_count = rootStats.newCorrectCount;
      submission.score = rootStats.score;
      submission.has_pending_review = rootStats.remainingPending > 0;
      submission.pending_count = rootStats.remainingPending;
    }

    await upsertSubmissionDb(submission);

    // 교사 수동 채점 정정 시에도 통합 원장에 동일 event_id 로 반영
    try {
      const ansObj = canUpdateHist
        ? history[targetHistIdx]?.answers?.[questionId]
        : submission.answers?.[questionId];
      const driveId = ansObj?.solution_drive_id;
      if (driveId) {
        const resolvedRoundTag = canUpdateHist
          ? history[targetHistIdx]?.set_index !== undefined
            ? `s${history[targetHistIdx].set_index}r${history[targetHistIdx].set_round || 1}`
            : `r${history[targetHistIdx].round || 1}`
          : `r${submission.current_round || 1}`;
        const solvedAtIso = canUpdateHist
          ? history[targetHistIdx]?.submitted_at || submission.submitted_at
          : submission.submitted_at;
        await recordSolveEventsToLedgerDb(studentId, [
          {
            event_id: `sub_${examId}_${resolvedRoundTag}_${questionId}`,
            source: submission.exam_title?.includes('[학습지]') ? 'worksheet' : 'test',
            source_title: submission.exam_title || '시험',
            drive_id: driveId,
            canonical_key: driveId,
            is_correct: isCorrect,
            solved_at: solvedAtIso || nowIso,
          },
        ]);
      }
    } catch (ledgerErr) {
      console.warn("Failed to sync manual override to ledger:", ledgerErr);
    }

    return NextResponse.json({
      success: true,
      submission,
      message: isCorrect ? "해당 문항이 [정답 인정]으로 수정되었습니다." : "해당 문항이 [오답 처리]로 수정되었습니다.",
    });
  } catch (error: any) {
    console.error("Student exam grade override error:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
