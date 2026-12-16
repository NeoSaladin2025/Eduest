import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { requireMenuPermission } from '@/lib/teacherPermissionServer';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

const EXAM_MASTER_FOLDER_ID = '1W1s2wPQnwXQI-i3Cwc8g1RfsajEGW-UC';

const EXCLUDED_VIRTUAL_IDS = new Set([
  'class_schedule_root_data',
  'student_menu_config_data',
  'student_session_guard_config_data',
  'teacher_menu_permissions_data',
  'test2_exam_papers_data',
  'test2_student_submissions_data',
  'test_bank_categories_data',
  'test_bank_items_data',
  'test_twin_problems_data',
  'textbook_builder_list_data',
  'textbook_builder_items_data',
]);

function filterOutTwinsAndVirtual<T extends { drive_id: string; parent_id?: string | null; name?: string | null }>(
  items: T[]
): T[] {
  const twinIds = new Set<string>();
  items.forEach((item) => {
    if (item.name && item.name.includes('쌍둥이')) {
      twinIds.add(item.drive_id);
    }
  });

  let added = true;
  while (added) {
    added = false;
    items.forEach((item) => {
      if (item.parent_id && twinIds.has(item.parent_id) && !twinIds.has(item.drive_id)) {
        twinIds.add(item.drive_id);
        added = true;
      }
    });
  }

  return items.filter(
    (item) => !EXCLUDED_VIRTUAL_IDS.has(item.drive_id) && !twinIds.has(item.drive_id)
  );
}

// 1️⃣ 학년별(또는 전체 학년) 라이브러리 폴더 목록 불러오기
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const grade = searchParams.get('grade');

  if (!grade) {
    return NextResponse.json({ error: 'Grade is required' }, { status: 400 });
  }

  try {
    const pageSize = 1000;
    let from = 0;
    const allItems: any[] = [];

    for (;;) {
      let query = supabase
        .from('exam_library')
        .select('id, drive_id, parent_id, name, type, grade, path_tags, question_image_drive_id')
        .eq('type', 'folder')
        .is('file_data', null)
        .order('drive_id', { ascending: true })
        .range(from, from + pageSize - 1);

      if (grade !== 'ALL') {
        query = query.eq('grade', grade);
      }

      const { data, error } = await query;
      if (error) throw error;
      if (!data || data.length === 0) break;
      allItems.push(...data);
      if (data.length < pageSize) break;
      from += pageSize;
    }

    const filteredItems = filterOutTwinsAndVirtual(allItems);

    return NextResponse.json({ items: filteredItems });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

// 1-2️⃣ 학생용 타 학년(선행/보충) 허용 폴더 트리 안전 조회 (조상 경로 + 하위 폴더/파일만 경량 반환)
export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { action, studentId } = body || {};

    if (action !== 'resolve_student_cross_grade' || !studentId) {
      return NextResponse.json({ error: 'Invalid action or studentId' }, { status: 400 });
    }

    const { data: student, error: studentErr } = await supabase
      .from('students')
      .select('id, grade, unlocked_folders')
      .eq('id', studentId)
      .maybeSingle();

    if (studentErr) throw studentErr;
    if (!student) {
      return NextResponse.json({ items: [] });
    }

    const unlockedIds: string[] = Array.isArray(student.unlocked_folders)
      ? Array.from(new Set(student.unlocked_folders.filter((id: any) => typeof id === 'string' && id.trim().length > 0)))
      : [];

    if (unlockedIds.length === 0) {
      return NextResponse.json({ items: [] });
    }

    const selectCols = 'id, drive_id, parent_id, name, type, grade, path_tags, question_image_drive_id';
    const collectedMap = new Map<string, any>();

    // 1. unlocked_folders 행 조회 후 본인 학년 이외의 타 학년 시드 폴더만 선별
    const seedRows: any[] = [];
    for (let i = 0; i < unlockedIds.length; i += 200) {
      const chunk = unlockedIds.slice(i, i + 200);
      const { data, error } = await supabase
        .from('exam_library')
        .select(selectCols)
        .in('drive_id', chunk)
        .is('file_data', null);
      if (error) throw error;
      if (data) seedRows.push(...data);
    }

    const crossSeedRows = seedRows.filter(
      (row) => row?.drive_id && !EXCLUDED_VIRTUAL_IDS.has(row.drive_id) && row.grade !== student.grade
    );

    if (crossSeedRows.length === 0) {
      return NextResponse.json({ items: [] });
    }

    crossSeedRows.forEach((row) => collectedMap.set(row.drive_id, row));

    // 2. 조상 경로(parent_id) 거슬러 올라가기 (최대 12단계)
    let ancestorFrontier = Array.from(
      new Set(
        crossSeedRows
          .map((r) => r.parent_id)
          .filter((pid): pid is string => !!pid && pid !== EXAM_MASTER_FOLDER_ID && !collectedMap.has(pid))
      )
    );

    for (let depth = 0; depth < 12 && ancestorFrontier.length > 0; depth++) {
      const nextFrontier: string[] = [];
      for (let i = 0; i < ancestorFrontier.length; i += 200) {
        const chunk = ancestorFrontier.slice(i, i + 200);
        const { data, error } = await supabase
          .from('exam_library')
          .select(selectCols)
          .in('drive_id', chunk)
          .is('file_data', null);
        if (error) throw error;
        (data || []).forEach((row: any) => {
          if (row?.drive_id && !EXCLUDED_VIRTUAL_IDS.has(row.drive_id) && !collectedMap.has(row.drive_id)) {
            collectedMap.set(row.drive_id, row);
            if (row.parent_id && row.parent_id !== EXAM_MASTER_FOLDER_ID && !collectedMap.has(row.parent_id)) {
              nextFrontier.push(row.parent_id);
            }
          }
        });
      }
      ancestorFrontier = Array.from(new Set(nextFrontier));
    }

    // 3. 하위 자손 폴더 및 파일 BFS 조회 (쌍둥이 폴더는 하위 탐색 중단)
    let childFrontier = Array.from(
      new Set(
        crossSeedRows
          .filter((r) => r.type === 'folder' && !(r.name && r.name.includes('쌍둥이')))
          .map((r) => r.drive_id)
      )
    );

    for (let depth = 0; depth < 12 && childFrontier.length > 0; depth++) {
      const nextFrontier: string[] = [];
      for (let i = 0; i < childFrontier.length; i += 100) {
        const chunk = childFrontier.slice(i, i + 100);
        let from = 0;
        const pageSize = 1000;
        for (;;) {
          const { data, error } = await supabase
            .from('exam_library')
            .select(selectCols)
            .in('parent_id', chunk)
            .is('file_data', null)
            .order('drive_id', { ascending: true })
            .range(from, from + pageSize - 1);
          if (error) throw error;
          if (!data || data.length === 0) break;

          data.forEach((row: any) => {
            if (!row?.drive_id || EXCLUDED_VIRTUAL_IDS.has(row.drive_id)) return;
            if (row.name && row.name.includes('쌍둥이')) return;
            if (!collectedMap.has(row.drive_id)) {
              collectedMap.set(row.drive_id, row);
              if (row.type === 'folder') {
                nextFrontier.push(row.drive_id);
              }
            }
          });

          if (data.length < pageSize) break;
          from += pageSize;
        }
      }
      childFrontier = Array.from(new Set(nextFrontier));
    }

    const filteredItems = filterOutTwinsAndVirtual(Array.from(collectedMap.values()));

    // 4. 혹시 DB에 해당 타 학년의 최상위 학년 루트 폴더 행이 없는 경우 가상 학년 루트 보완
    const existingGradesRoot = new Set<string>();
    const presentIds = new Set(filteredItems.map((it) => it.drive_id));
    filteredItems.forEach((it) => {
      if (
        it.type === 'folder' &&
        it.grade &&
        (!it.parent_id || it.parent_id === EXAM_MASTER_FOLDER_ID || it.name?.trim() === it.grade.trim())
      ) {
        existingGradesRoot.add(it.grade);
      }
    });

    const missingRootGrades = Array.from(
      new Set(
        crossSeedRows
          .map((r) => r.grade)
          .filter((g): g is string => !!g && g !== student.grade && !existingGradesRoot.has(g))
      )
    );

    if (missingRootGrades.length > 0) {
      for (const mg of missingRootGrades) {
        const virtualRootId = `__virtual_grade_root_${mg}`;
        filteredItems.forEach((it) => {
          if (it.grade === mg && (!it.parent_id || !presentIds.has(it.parent_id))) {
            it.parent_id = virtualRootId;
          }
        });
        filteredItems.push({
          id: virtualRootId,
          drive_id: virtualRootId,
          parent_id: EXAM_MASTER_FOLDER_ID,
          name: mg,
          type: 'folder',
          grade: mg,
          path_tags: [],
          question_image_drive_id: null,
        });
      }
    }

    return NextResponse.json({ items: filteredItems });
  } catch (error: any) {
    console.error('Cross-grade library resolve error:', error);
    return NextResponse.json({ error: error.message || 'Failed to resolve cross-grade library' }, { status: 500 });
  }
}

// 2️⃣ 학생의 개별 또는 다중 일괄 회차 권한(배열) 저장하기 (단일 studentId & 다중 studentIds, ADD / OVERWRITE 모드 지원)
export async function PATCH(request: Request) {
  try {
    // 🛡️ 관리자 권한 확인 (외부 무단 호출 차단)
    const auth = await requireMenuPermission('students', 'write');
    if (!auth.ok) return auth.response;

    const body = await request.json();
    const { studentId, studentIds, unlockedFolders, mode = 'ADD' } = body;

    const targetStudentIds: string[] = Array.isArray(studentIds)
      ? studentIds.filter(Boolean)
      : (studentId ? [studentId] : []);

    if (targetStudentIds.length === 0 || !Array.isArray(unlockedFolders)) {
      return NextResponse.json({ error: 'Invalid parameters: studentIds and unlockedFolders are required' }, { status: 400 });
    }

    // [단일 학생 + OVERWRITE] 기본 레거시 케이스 빠른 처리
    if (targetStudentIds.length === 1 && mode === 'OVERWRITE') {
      const { data, error } = await supabase
        .from('students')
        .update({ unlocked_folders: unlockedFolders })
        .eq('id', targetStudentIds[0])
        .select('id, unlocked_folders');

      if (error) throw error;
      return NextResponse.json({ success: true, data, updatedCount: 1 });
    }

    // [다중 학생 OVERWRITE 모드: 선택된 폴더 목록으로 일괄 덮어쓰기]
    if (mode === 'OVERWRITE') {
      const { data, error } = await supabase
        .from('students')
        .update({ unlocked_folders: unlockedFolders })
        .in('id', targetStudentIds)
        .select('id, unlocked_folders');

      if (error) throw error;
      return NextResponse.json({ success: true, data, updatedCount: data?.length || 0 });
    }

    // [기본 모드: ADD 모드 - 기존 권한에 선택된 폴더 합집합(Union) 추가]
    const { data: existingStudents, error: fetchErr } = await supabase
      .from('students')
      .select('id, unlocked_folders')
      .in('id', targetStudentIds);

    if (fetchErr) throw fetchErr;

    const updatePromises = (existingStudents || []).map(async (student: any) => {
      const currentList: string[] = Array.isArray(student.unlocked_folders) ? student.unlocked_folders : [];
      const mergedSet = new Set<string>([...currentList, ...unlockedFolders]);
      const mergedList = Array.from(mergedSet);

      return supabase
        .from('students')
        .update({ unlocked_folders: mergedList })
        .eq('id', student.id)
        .select('id, unlocked_folders');
    });

    const results = await Promise.all(updatePromises);
    const updatedStudents = results.map(r => r.data?.[0]).filter(Boolean);

    return NextResponse.json({
      success: true,
      updatedCount: updatedStudents.length,
      data: updatedStudents
    });
  } catch (error: any) {
    console.error('Permission Update Error:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
