import { createClient } from "@supabase/supabase-js";
import { NextRequest, NextResponse } from "next/server";
import { google } from "googleapis";
import type { TreasureConfig } from "@/app/teacher/exammgr/treasureTypes";
import { getDisallowedExtraStudentsForPersonalExam, isPersonalOnlyExam } from "@/lib/personalExamLock";
import { requireAnyMenuPermission, requireMenuPermission } from "@/lib/teacherPermissionServer";
import {
  getAllExamPapersDb,
  getExamPapersByStudentDb,
  getExamPaperByIdDb,
  getExamPapersByIdsDb,
  upsertExamPaperDb,
  upsertExamPapersDb,
  deleteExamPaperDb,
  getSubmissionsByExamDb,
  deleteSubmissionsByExamIdDb,
} from "@/lib/test2DbStore";

export type { TreasureConfig };

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

const RECORD_DRIVE_ID = "test2_exam_papers_data";
const SUBMISSIONS_RECORD_DRIVE_ID = "test2_student_submissions_data";

export interface ExamSubQuestion {
  label: string;
  answer: string;
}

export interface ExamQuestion {
  id: string;
  drive_id: string;
  name: string;
  image_url: string;
  answer: string;
  raw_answer: string;
  solution_drive_id: string;
  points?: number;
  folder_name?: string | null;
  book_name?: string | null;
  unit_path?: string | null;
  question_number?: number | null;
  display_name?: string | null;
  is_descriptive?: boolean;
  question_type?: 'MULTIPLE' | 'SHORT' | 'DESCRIPTIVE';
  sub_questions?: ExamSubQuestion[];
  is_twin?: boolean;
  twin_round?: string;
  parent_question_id?: string;
  question_html?: string;
  choices?: string[];
  original_short_answer?: string;
}

export interface StudentOverrideConfig {
  enable_lockdown?: boolean;
  require_proof_image?: boolean;
}

export interface ExamPaper {
  id: string;
  title: string;
  grade: string;
  duration_min: number;
  questions: ExamQuestion[];
  assigned_student_ids: string[];
  is_wrong_review?: boolean;
  is_special?: boolean;
  is_treasure_hunt?: boolean;
  paper_category?: 'test' | 'worksheet';
  treasure_config?: TreasureConfig;
  require_proof_image?: boolean;
  enable_lockdown?: boolean;
  remind_popup?: boolean;
  student_overrides?: Record<string, StudentOverrideConfig>;
  parent_exam_id?: string;
  filter_chip_ids?: string[];
  wrong_round?: number;
  base_exam_title?: string;
  is_twin_variant?: boolean;
  wrong_exam_mode?: 'twin' | 'original';
  target_student_name?: string;
  target_student_id?: string;
  created_at: string;
  updated_at: string;
}

// 헬퍼: DB에서 전체 시험지 목록 가져오기 (정규화 exam_papers 테이블 사용)
async function getExamPapers(): Promise<ExamPaper[]> {
  return getAllExamPapersDb();
}

// GET: 시험지 목록 또는 특정 시험지 상세 조회
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const examId = searchParams.get("examId");
    const studentId = searchParams.get("studentId");

    if (examId) {
      const exam = await getExamPaperByIdDb(examId);
      if (!exam) {
        return NextResponse.json({ success: false, error: "시험지를 찾을 수 없습니다." }, { status: 404 });
      }
      return NextResponse.json({ success: true, exam });
    }

    if (studentId) {
      const exams = await getExamPapersByStudentDb(studentId);
      return NextResponse.json({ success: true, exams });
    }

    const exams = await getExamPapers();
    return NextResponse.json({ success: true, exams });
  } catch (error: any) {
    console.error("Exam GET error:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

// 헬퍼: Google Drive 클라이언트
function getDriveClient() {
  const keyString = process.env.GOOGLE_SERVICE_ACCOUNT_KEY;
  if (!keyString) return null;
  try {
    const credentials = JSON.parse(keyString);
    if (credentials.private_key) {
      credentials.private_key = credentials.private_key.replace(/\\n/g, '\n');
    }
    const auth = new google.auth.GoogleAuth({
      credentials,
      scopes: ['https://www.googleapis.com/auth/drive'],
    });
    return google.drive({ version: 'v3', auth });
  } catch (e) {
    console.error("Google Auth initialization error:", e);
    return null;
  }
}

// POST: 신규 시험지 또는 맞춤 학습지 생성
export async function POST(req: NextRequest) {
  try {
    const auth = await requireAnyMenuPermission([
      { menuId: "exammgr", required: "write" },
      { menuId: "textbookanalytics", required: "write" },
    ]);
    if (!auth.ok) return auth.response;

    const body = await req.json();
    const { 
      title, 
      grade, 
      duration_min, 
      questions, 
      assigned_student_ids, 
      is_wrong_review, 
      is_special, 
      is_treasure_hunt,
      paper_category,
      treasure_config,
      require_proof_image, 
      enable_lockdown,
      remind_popup,
      student_overrides,
      parent_exam_id,
      filter_chip_ids,
      wrong_round,
      base_exam_title,
      is_twin_variant,
      wrong_exam_mode,
      target_student_name,
      target_student_id
    } = body;

    if (!title || !questions || !Array.isArray(questions) || questions.length === 0) {
      return NextResponse.json(
        { success: false, error: "시험지 제목과 1개 이상의 문제가 필요합니다." },
        { status: 400 }
      );
    }

    const parsedDurationMin =
      typeof duration_min === 'number' && !isNaN(duration_min)
        ? Math.max(0, duration_min)
        : duration_min !== undefined && duration_min !== null && duration_min !== '' && !isNaN(Number(duration_min))
        ? Math.max(0, Number(duration_min))
        : 50;

    const newExam: ExamPaper = {
      id: `exam_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      title: title.trim(),
      grade: grade || "공통",
      duration_min: parsedDurationMin,
      questions: questions.map((q: any, idx: number) => {
        const ans = String(q.answer ?? "").trim();
        const derivedType = q.question_type || (q.is_descriptive ? 'DESCRIPTIVE' : (/^[1-5]$/.test(ans) ? 'MULTIPLE' : 'SHORT'));
        return {
          id: q.id || `q_${idx + 1}_${Date.now()}`,
          drive_id: q.drive_id,
          name: q.name,
          image_url: q.image_url || "",
          answer: ans,
          raw_answer: String(q.raw_answer ?? "").trim(),
          solution_drive_id: q.solution_drive_id || q.drive_id,
          points: typeof q.points === 'number' && !isNaN(q.points) ? q.points : (questions.length > 0 ? Math.floor(1000 / questions.length) / 10 : 0),
          folder_name: q.folder_name || null,
          question_number: typeof q.question_number === 'number' ? q.question_number : null,
          display_name: q.display_name || null,
          is_descriptive: derivedType === 'DESCRIPTIVE' || !!q.is_descriptive,
          question_type: derivedType,
          sub_questions: Array.isArray(q.sub_questions) && q.sub_questions.length > 0 ? q.sub_questions : undefined,
          is_twin: q.is_twin ? true : undefined,
          twin_round: typeof q.twin_round === 'string' ? q.twin_round : undefined,
          parent_question_id: typeof q.parent_question_id === 'string' ? q.parent_question_id : undefined,
          question_html: typeof q.question_html === 'string' ? q.question_html : undefined,
          choices: Array.isArray(q.choices) && q.choices.length > 0 ? q.choices.map((c: any) => String(c ?? '')) : undefined,
          original_short_answer: typeof q.original_short_answer === 'string' && q.original_short_answer.trim() ? q.original_short_answer.trim() : undefined,
        };
      }),
      assigned_student_ids: Array.isArray(assigned_student_ids) ? assigned_student_ids : [],
      is_wrong_review: !!is_wrong_review,
      is_special: !!is_special,
      is_treasure_hunt: !!is_treasure_hunt || title.trim().startsWith('[보물') || title.trim().includes('보물회수'),
      paper_category: paper_category === 'worksheet' ? 'worksheet' : 'test',
      treasure_config: treasure_config || undefined,
      require_proof_image: !!require_proof_image,
      enable_lockdown: !!enable_lockdown,
      remind_popup: !!remind_popup,
      student_overrides: typeof student_overrides === 'object' && student_overrides !== null ? student_overrides : {},
      parent_exam_id: parent_exam_id || undefined,
      filter_chip_ids: Array.isArray(filter_chip_ids) ? filter_chip_ids : [],
      wrong_round: typeof wrong_round === 'number' ? wrong_round : undefined,
      base_exam_title: typeof base_exam_title === 'string' ? base_exam_title : undefined,
      is_twin_variant: typeof is_twin_variant === 'boolean' ? is_twin_variant : undefined,
      wrong_exam_mode: wrong_exam_mode === 'twin' || wrong_exam_mode === 'original' ? wrong_exam_mode : undefined,
      target_student_name: typeof target_student_name === 'string' ? target_student_name : undefined,
      target_student_id: typeof target_student_id === 'string' ? target_student_id : undefined,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    await upsertExamPaperDb(newExam);

    return NextResponse.json({ success: true, exam: newExam });
  } catch (error: any) {
    console.error("Exam POST error:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

// PUT: 기존 시험지 수정 (제목, 학생 배정, 문제 등)
export async function PUT(req: NextRequest) {
  try {
    const auth = await requireMenuPermission("exammgr", "write");
    if (!auth.ok) return auth.response;

    const body = await req.json();
    const { 
      examId, 
      title, 
      grade, 
      duration_min, 
      questions, 
      assigned_student_ids,
      allow_multi_student,
      require_proof_image,
      enable_lockdown,
      remind_popup,
      student_overrides,
      filter_chip_ids
    } = body;

    if (!examId) {
      return NextResponse.json({ success: false, error: "examId가 필요합니다." }, { status: 400 });
    }

    const current = await getExamPaperByIdDb(examId);

    if (!current) {
      return NextResponse.json({ success: false, error: "수정할 시험지를 찾을 수 없습니다." }, { status: 404 });
    }

    if (
      assigned_student_ids !== undefined &&
      Array.isArray(assigned_student_ids) &&
      !allow_multi_student &&
      isPersonalOnlyExam(current)
    ) {
      const disallowed = getDisallowedExtraStudentsForPersonalExam(current, assigned_student_ids);
      if (disallowed.length > 0) {
        const ownerLabel = current.target_student_name ? `'${current.target_student_name}' 학생 ` : "";
        return NextResponse.json(
          {
            success: false,
            error: `${ownerLabel}1인 전용 보물회수/오답 시험지에는 다른 학생을 임의로 추가 배정할 수 없습니다. (정말 필요한 경우 배정 관리의 '전용 잠금 해제'를 사용해주세요.)`,
          },
          { status: 400 }
        );
      }
    }
    const nextDurationMin =
      duration_min !== undefined ? Math.max(0, Number(duration_min) || 0) : current.duration_min;
    const syncedTreasureConfig =
      duration_min !== undefined && current.treasure_config
        ? { ...current.treasure_config, base_duration_min: nextDurationMin }
        : current.treasure_config;

    const updatedExam: ExamPaper = {
      ...current,
      title: title !== undefined ? title.trim() : current.title,
      grade: grade !== undefined ? grade : current.grade,
      duration_min: nextDurationMin,
      treasure_config: syncedTreasureConfig,
      questions: questions !== undefined ? questions.map((q: any) => {
        const ans = String(q.answer ?? "").trim();
        const derivedType = q.question_type || (q.is_descriptive ? 'DESCRIPTIVE' : (/^[1-5]$/.test(ans) ? 'MULTIPLE' : 'SHORT'));
        return {
          ...q,
          is_descriptive: derivedType === 'DESCRIPTIVE' || !!q.is_descriptive,
          question_type: derivedType,
          sub_questions: Array.isArray(q.sub_questions) && q.sub_questions.length > 0 ? q.sub_questions : undefined,
          choices: Array.isArray(q.choices) && q.choices.length > 0 ? q.choices.map((c: any) => String(c ?? '')) : undefined,
          original_short_answer: typeof q.original_short_answer === 'string' && q.original_short_answer.trim() ? q.original_short_answer.trim() : undefined,
        };
      }) : current.questions,
      assigned_student_ids:
        assigned_student_ids !== undefined ? assigned_student_ids : current.assigned_student_ids,
      require_proof_image: require_proof_image !== undefined ? !!require_proof_image : current.require_proof_image,
      enable_lockdown: enable_lockdown !== undefined ? !!enable_lockdown : current.enable_lockdown,
      remind_popup: remind_popup !== undefined ? !!remind_popup : current.remind_popup,
      student_overrides: student_overrides !== undefined ? student_overrides : current.student_overrides,
      filter_chip_ids: filter_chip_ids !== undefined ? (Array.isArray(filter_chip_ids) ? filter_chip_ids : []) : current.filter_chip_ids,
      updated_at: new Date().toISOString(),
    };

    await upsertExamPaperDb(updatedExam);

    return NextResponse.json({ success: true, exam: updatedExam });
  } catch (error: any) {
    console.error("Exam PUT error:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

// PATCH: 일괄 배정 / 일괄 필터칩 변경 (선택된 ID 행만 부분 업데이트)
export async function PATCH(req: NextRequest) {
  try {
    const auth = await requireAnyMenuPermission([
      { menuId: "exammgr", required: "write" },
      { menuId: "textbookanalytics", required: "write" },
    ]);
    if (!auth.ok) return auth.response;

    const body = await req.json();
    const { action, examIds, mode, targetStudentIds, chipIds } = body;

    if (!Array.isArray(examIds) || examIds.length === 0) {
      return NextResponse.json({ success: false, error: "대상 시험지 ID가 필요합니다." }, { status: 400 });
    }

    const targetExams = await getExamPapersByIdsDb(examIds);
    const now = new Date().toISOString();

    if (action === "batch_assign") {
      let appliedCount = 0;
      let skippedPersonalCount = 0;
      const toSave: ExamPaper[] = [];
      const studentList = Array.isArray(targetStudentIds) ? targetStudentIds : [];

      for (const ex of targetExams) {
        if (isPersonalOnlyExam(ex)) {
          skippedPersonalCount++;
          continue;
        }
        appliedCount++;
        let nextStudentIds: string[] = [];
        if (mode === "add") {
          nextStudentIds = Array.from(new Set([...(ex.assigned_student_ids || []), ...studentList]));
        } else if (mode === "replace") {
          nextStudentIds = [...studentList];
        } else {
          nextStudentIds = [];
        }
        toSave.push({
          ...ex,
          assigned_student_ids: nextStudentIds,
          updated_at: now,
        });
      }

      if (appliedCount === 0) {
        return NextResponse.json({
          success: true,
          appliedCount: 0,
          skippedPersonalCount,
          updatedExams: [],
        });
      }

      await upsertExamPapersDb(toSave);
      return NextResponse.json({
        success: true,
        appliedCount,
        skippedPersonalCount,
        updatedExams: toSave,
      });
    }

    if (action === "batch_chips") {
      const nextChipInput = Array.isArray(chipIds) ? chipIds : [];
      const toSave: ExamPaper[] = targetExams.map((ex) => {
        const currentChips = Array.isArray(ex.filter_chip_ids) ? ex.filter_chip_ids : [];
        let nextChips: string[] = [];
        if (mode === "add") {
          nextChips = Array.from(new Set([...currentChips, ...nextChipInput]));
        } else if (mode === "remove") {
          const toRemove = new Set(nextChipInput);
          nextChips = currentChips.filter((id) => !toRemove.has(id));
        } else {
          nextChips = [...nextChipInput];
        }
        return {
          ...ex,
          filter_chip_ids: nextChips,
          updated_at: now,
        };
      });

      await upsertExamPapersDb(toSave);
      return NextResponse.json({
        success: true,
        appliedCount: toSave.length,
        updatedExams: toSave,
      });
    }

    return NextResponse.json({ success: false, error: "지원하지 않는 action입니다." }, { status: 400 });
  } catch (error: any) {
    console.error("Exam PATCH error:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

// DELETE: 시험지 삭제 및 연동된 제출 기록 / 구글 드라이브 인증샷 일괄 삭제
export async function DELETE(req: NextRequest) {
  try {
    const auth = await requireAnyMenuPermission([
      { menuId: "exammgr", required: "write" },
      { menuId: "textbookanalytics", required: "write" },
    ]);
    if (!auth.ok) return auth.response;

    const { searchParams } = new URL(req.url);
    const examId = searchParams.get("examId");

    if (!examId) {
      return NextResponse.json({ success: false, error: "examId가 필요합니다." }, { status: 400 });
    }

    // textbookanalytics 단독 권한자는 학습지(worksheet)만 삭제 가능하도록 보호
    if (!auth.isSuperAdmin) {
      const targetPaper = await getExamPaperByIdDb(examId);
      if (targetPaper && targetPaper.paper_category !== "worksheet") {
        const examAuth = await requireMenuPermission("exammgr", "write");
        if (!examAuth.ok) return examAuth.response;
      }
    }

    // 1. 기존 시험지 목록에서 삭제
    await deleteExamPaperDb(examId);

    // 2. 제출 기록 확인 및 삭제할 구글 드라이브 인증샷 fileId 수집
    const relatedSubmissions = await getSubmissionsByExamDb(examId);

    const proofDriveIds = new Set<string>();

    for (const sub of relatedSubmissions) {
      // 2-1. sub.proof_images 배열 검사
      if (Array.isArray(sub.proof_images)) {
        for (const p of sub.proof_images) {
          if (p?.drive_id && typeof p.drive_id === "string" && p.drive_id.trim()) {
            proofDriveIds.add(p.drive_id.trim());
          }
        }
      }
      // 2-2. sub.answers 객체 내부 proof_image_drive_id 검사
      if (sub.answers && typeof sub.answers === "object") {
        for (const key of Object.keys(sub.answers)) {
          const ans = sub.answers[key];
          if (
            ans?.proof_image_drive_id &&
            typeof ans.proof_image_drive_id === "string" &&
            ans.proof_image_drive_id.trim()
          ) {
            proofDriveIds.add(ans.proof_image_drive_id.trim());
          }
        }
      }
    }

    // 3. 구글 드라이브에서 인증 사진 파일 영구 삭제 또는 학생 폴더에서 연결 해제
    let deletedProofsCount = 0;
    if (proofDriveIds.size > 0) {
      try {
        const drive = getDriveClient();
        if (drive) {
          const deletePromises = Array.from(proofDriveIds).map(async (fileId) => {
            // 1단계: 영구 삭제 시도
            try {
              await drive.files.delete({ fileId, supportsAllDrives: true });
              deletedProofsCount++;
              console.log(`✅ Google Drive proof image permanently deleted: ${fileId}`);
              return;
            } catch (delErr: any) {
              // 2단계: 휴지통 이동 시도
              try {
                await drive.files.update({
                  fileId,
                  requestBody: { trashed: true },
                  supportsAllDrives: true,
                });
                deletedProofsCount++;
                console.log(`✅ Google Drive proof image moved to trash: ${fileId}`);
                return;
              } catch (trashErr: any) {
                // 3단계: 소유권 제약 시 부모 폴더(학생 폴더)에서 완전히 분리(removeParents)
                try {
                  const fileMeta = await drive.files.get({
                    fileId,
                    fields: "id, parents",
                    supportsAllDrives: true,
                  });
                  const parents = fileMeta.data.parents;
                  if (parents && parents.length > 0) {
                    for (const parentId of parents) {
                      await drive.files.update({
                        fileId,
                        removeParents: parentId,
                        supportsAllDrives: true,
                      });
                    }
                    deletedProofsCount++;
                    console.log(`✅ Google Drive proof image detached from parents (removed from student folder): ${fileId}`);
                    return;
                  }
                } catch (detachErr: any) {
                  console.warn(`⚠️ Failed to detach Google Drive file ${fileId}:`, detachErr?.message);
                }
              }
            }
          });
          await Promise.allSettled(deletePromises);

          // 4단계: 학생 드라이브 폴더의 list.json에서도 해당 인증샷 레코드 정리
          const relatedStudentIds = Array.from(new Set(relatedSubmissions.map((s: any) => s.student_id).filter(Boolean)));
          if (relatedStudentIds.length > 0) {
            try {
              const { data: students } = await supabase
                .from("students")
                .select("id, drive_folder_id")
                .in("id", relatedStudentIds);

              if (students && students.length > 0) {
                for (const st of students) {
                  if (!st.drive_folder_id) continue;
                  try {
                    const listRes = await drive.files.list({
                      q: `'${st.drive_folder_id}' in parents and name = 'list.json' and trashed = false`,
                      fields: "files(id, name)",
                      supportsAllDrives: true,
                    });
                    for (const f of listRes.data.files || []) {
                      if (!f.id) continue;
                      try {
                        const contentRes: any = await (drive.files.get as any)({ fileId: f.id, alt: "media" });
                        let records = contentRes?.data;
                        if (typeof records === "string") {
                          try { records = JSON.parse(records); } catch {}
                        }
                        if (Array.isArray(records)) {
                          const originalLen = records.length;
                          const filteredRecords = records.filter((r: any) => !proofDriveIds.has(r.id));
                          if (filteredRecords.length !== originalLen) {
                            await (drive.files.update as any)({
                              fileId: f.id,
                              media: {
                                mimeType: "application/json",
                                body: JSON.stringify(filteredRecords, null, 2),
                              },
                              supportsAllDrives: true,
                            });
                            console.log(`✅ Cleaned up ${originalLen - filteredRecords.length} records in student list.json (${f.id})`);
                          }
                        }
                      } catch (readErr: any) {
                        console.warn(`Failed reading/updating list.json ${f.id}:`, readErr?.message);
                      }
                    }
                  } catch (folderErr: any) {
                    console.warn(`Failed checking student folder ${st.drive_folder_id}:`, folderErr?.message);
                  }
                }
              }
            } catch (stErr: any) {
              console.warn("Error fetching students for list.json cleanup:", stErr?.message);
            }
          }
        }
      } catch (driveErr) {
        console.error("Google Drive deletion processing error:", driveErr);
      }
    }

    // 5. 연동된 제출 기록 및 임시 진행 상태가 있다면 DB에서 정리 삭제
    if (relatedSubmissions.length > 0) {
      await deleteSubmissionsByExamIdDb(examId);
    } else {
      // 초기화 이력만 남아있을 수도 있으므로 함께 정리
      await deleteSubmissionsByExamIdDb(examId);
    }
    try {
      await supabase.from("student_temp_progress").delete().eq("exam_id", examId);
    } catch (tempDelErr) {
      console.warn("Failed to delete student_temp_progress for deleted exam:", tempDelErr);
    }

    return NextResponse.json({
      success: true,
      message: `시험지가 삭제되었습니다.${proofDriveIds.size > 0 ? ` (연동된 인증샷 ${deletedProofsCount}장 구글 드라이브 삭제 및 정리 완료)` : ""}`,
      deletedProofsCount,
    });
  } catch (error: any) {
    console.error("Exam DELETE error:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
