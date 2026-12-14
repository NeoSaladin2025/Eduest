import { createClient } from '@supabase/supabase-js';
import { NextRequest, NextResponse } from 'next/server';
import {
  PublishedTextbook,
  PublishedTextbookItem,
  PublishedTextbookMode,
  PublishedTextbookSourceRef,
  SimpleStudentOption,
  TextbookAssignment,
} from '@/lib/textbookPublishTypes';
import { TextbookUnit } from '@/lib/textbookTypes';
import { getMaxDepthOfUnits, recomputeUnitCodes } from '@/lib/textbookTreeUtils';
import { requireMenuPermission } from '@/lib/teacherPermissionServer';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

const PUBLISHED_TEXTBOOKS_DRIVE_ID = 'published_textbooks_list_data';
const TEXTBOOK_ASSIGNMENTS_DRIVE_ID = 'textbook_assignments_data';

async function getPublishedTextbooks(): Promise<PublishedTextbook[]> {
  const { data } = await supabase
    .from('exam_library')
    .select('file_data')
    .eq('drive_id', PUBLISHED_TEXTBOOKS_DRIVE_ID)
    .maybeSingle();

  if (!data?.file_data) return [];
  try {
    const parsed = JSON.parse(data.file_data);
    return Array.isArray(parsed.publishedTextbooks) ? parsed.publishedTextbooks : [];
  } catch {
    return [];
  }
}

async function savePublishedTextbooks(publishedTextbooks: PublishedTextbook[]) {
  const jsonString = JSON.stringify({
    publishedTextbooks,
    updated_at: new Date().toISOString(),
  });

  const { error } = await supabase.from('exam_library').upsert(
    {
      drive_id: PUBLISHED_TEXTBOOKS_DRIVE_ID,
      name: 'published_textbooks_list.json',
      type: 'file',
      grade: '공통',
      file_data: jsonString,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'drive_id' }
  );

  if (error) throw new Error(`생성 교재 저장 실패: ${error.message}`);
}

async function getTextbookAssignments(): Promise<TextbookAssignment[]> {
  const { data } = await supabase
    .from('exam_library')
    .select('file_data')
    .eq('drive_id', TEXTBOOK_ASSIGNMENTS_DRIVE_ID)
    .maybeSingle();

  if (!data?.file_data) return [];
  try {
    const parsed = JSON.parse(data.file_data);
    return Array.isArray(parsed.assignments) ? parsed.assignments : [];
  } catch {
    return [];
  }
}

async function saveTextbookAssignments(assignments: TextbookAssignment[]) {
  const jsonString = JSON.stringify({
    assignments,
    updated_at: new Date().toISOString(),
  });

  const { error } = await supabase.from('exam_library').upsert(
    {
      drive_id: TEXTBOOK_ASSIGNMENTS_DRIVE_ID,
      name: 'textbook_assignments.json',
      type: 'file',
      grade: '공통',
      file_data: jsonString,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'drive_id' }
  );

  if (error) throw new Error(`교재 배정 저장 실패: ${error.message}`);
}

/**
 * 입력 단원 트리 ID 매핑 & 계층 번호 정규화
 */
function normalizePublishedTreeAndItems(
  publishedId: string,
  rawUnits: any[],
  rawItems: any[]
): { units: TextbookUnit[]; items: PublishedTextbookItem[] } {
  const oldIdToNewId = new Map<string, string>();
  const newIdToCode = new Map<string, string>();

  function cloneUnits(
    nodes: any[],
    parentId: string | null,
    depth: number,
    codePrefix: string
  ): TextbookUnit[] {
    return (nodes || []).map((node, idx) => {
      const order = idx + 1;
      const code = codePrefix ? `${codePrefix}.${order}` : `${order}`;
      const newId =
        typeof node.id === 'string' && node.id.startsWith('pu_')
          ? node.id
          : `pu_${Date.now()}_${depth}_${order}_${Math.random().toString(36).substring(2, 6)}`;

      if (node.id) {
        oldIdToNewId.set(node.id, newId);
      }
      newIdToCode.set(newId, code);

      const children = Array.isArray(node.children)
        ? cloneUnits(node.children, newId, depth + 1, code)
        : [];

      return {
        id: newId,
        textbook_id: publishedId,
        parent_id: parentId,
        name: String(node.name || `단원 ${order}`).trim(),
        depth,
        code,
        order_index: order,
        children,
      };
    });
  }

  const normalizedUnits = recomputeUnitCodes(cloneUnits(rawUnits, null, 1, ''));

  // unit별 order_index 부여
  const perUnitOrder = new Map<string, number>();
  const normalizedItems: PublishedTextbookItem[] = [];

  for (const item of rawItems || []) {
    const mappedUnitId = oldIdToNewId.get(item.unit_id) || item.unit_id;
    if (!mappedUnitId) continue;

    const nextOrder = (perUnitOrder.get(mappedUnitId) || 0) + 1;
    perUnitOrder.set(mappedUnitId, nextOrder);

    normalizedItems.push({
      id:
        typeof item.id === 'string' && item.id.startsWith('pti_')
          ? item.id
          : `pti_${Date.now()}_${normalizedItems.length}_${Math.random().toString(36).substring(2, 6)}`,
      published_textbook_id: publishedId,
      unit_id: mappedUnitId,
      unit_code: newIdToCode.get(mappedUnitId) || item.unit_code || null,
      drive_id: item.drive_id,
      name: item.name,
      display_name: item.display_name || null,
      question_number: item.question_number ?? null,
      question_image_drive_id: item.question_image_drive_id || null,
      folder_name: item.folder_name || null,
      folder_path: item.folder_path || null,
      source_book_id: item.source_book_id || null,
      source_book_name: item.source_book_name || null,
      source_unit_name: item.source_unit_name || null,
      order_index: nextOrder,
    });
  }

  return { units: normalizedUnits, items: normalizedItems };
}

// GET:
// - ?studentId=... -> 학생 포털 '내 교재'용 배정 교재 목록 반환
// - 기본(교사용) -> 전체 생성 교재 + 배정 현황 + 학년 무관 전체 학생 목록 반환
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const studentId = searchParams.get('studentId');

    const [publishedTextbooks, assignments] = await Promise.all([
      getPublishedTextbooks(),
      getTextbookAssignments(),
    ]);

    if (studentId) {
      const studentAssignments = assignments.filter((a) => a.student_id === studentId);
      const assignedMap = new Map(studentAssignments.map((a) => [a.published_textbook_id, a]));

      const myBooks = publishedTextbooks
        .filter((tb) => assignedMap.has(tb.id))
        .map((tb) => ({
          ...tb,
          assignment: assignedMap.get(tb.id)!,
        }))
        .sort((a, b) =>
          (b.assignment.assigned_at || '').localeCompare(a.assignment.assigned_at || '')
        );

      return NextResponse.json({
        success: true,
        textbooks: myBooks,
      });
    }

    const auth = await requireMenuPermission('textbookpubmgr', 'read');
    if (!auth.ok) return auth.response;

    const { data: studentRows, error: stuErr } = await supabase
      .from('students')
      .select('id, name, grade')
      .order('grade', { ascending: true })
      .order('name', { ascending: true });

    if (stuErr) {
      console.error('Failed to fetch students for textbook assignment:', stuErr);
    }

    const students: SimpleStudentOption[] = (studentRows || []).map((s: any) => ({
      id: s.id,
      name: s.name,
      grade: s.grade || '미지정',
    }));

    return NextResponse.json({
      success: true,
      publishedTextbooks,
      assignments,
      students,
    });
  } catch (error: any) {
    console.error('Published textbook GET error:', error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

// POST: 실전 교재 생성 / 수정 / 삭제 및 학년 무관 학생 배정
export async function POST(req: NextRequest) {
  try {
    const auth = await requireMenuPermission('textbookpubmgr', 'write');
    if (!auth.ok) return auth.response;

    const body = await req.json();
    const { action } = body;

    const [publishedTextbooks, assignments] = await Promise.all([
      getPublishedTextbooks(),
      getTextbookAssignments(),
    ]);

    // 1. 실전 교재 생성 (통째로 / 단원·문항 선별 / 복수 교재 믹스)
    if (action === 'create_published_textbook') {
      const {
        title,
        description,
        grade_tag,
        publish_mode,
        source_books,
        units: rawUnits,
        items: rawItems,
      } = body;

      if (!title || !String(title).trim()) {
        return NextResponse.json({ success: false, error: '교재명을 입력해주세요.' }, { status: 400 });
      }
      if (!Array.isArray(rawUnits) || rawUnits.length === 0) {
        return NextResponse.json(
          { success: false, error: '최소 1개 이상의 단원을 포함해주세요.' },
          { status: 400 }
        );
      }

      const publishedId = `ptb_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
      const { units, items } = normalizePublishedTreeAndItems(publishedId, rawUnits, rawItems || []);

      const resolvedMode: PublishedTextbookMode =
        publish_mode === 'full' || publish_mode === 'mixed' || publish_mode === 'selective'
          ? publish_mode
          : Array.isArray(source_books) && source_books.length > 1
          ? 'mixed'
          : 'selective';

      const sourceBooksClean: PublishedTextbookSourceRef[] = Array.isArray(source_books)
        ? source_books.map((sb: any) => ({
            id: String(sb.id),
            name: String(sb.name),
            grade: String(sb.grade || '공통'),
          }))
        : [];

      const now = new Date().toISOString();
      const newBook: PublishedTextbook = {
        id: publishedId,
        title: String(title).trim(),
        description: description ? String(description).trim() : '',
        grade_tag: grade_tag ? String(grade_tag) : sourceBooksClean[0]?.grade || '공통',
        publish_mode: resolvedMode,
        source_books: sourceBooksClean,
        units,
        items,
        max_depth: getMaxDepthOfUnits(units),
        created_at: now,
        updated_at: now,
      };

      const updated = [newBook, ...publishedTextbooks];
      await savePublishedTextbooks(updated);

      return NextResponse.json({
        success: true,
        textbook: newBook,
        publishedTextbooks: updated,
      });
    }

    // 2. 생성된 교재 구성 수정 (제목, 설명, 단원, 문항, 추가 믹스 반영)
    if (action === 'update_published_textbook') {
      const {
        id,
        title,
        description,
        grade_tag,
        publish_mode,
        source_books,
        units: rawUnits,
        items: rawItems,
      } = body;

      if (!id) {
        return NextResponse.json({ success: false, error: '교재 ID가 필요합니다.' }, { status: 400 });
      }

      const idx = publishedTextbooks.findIndex((t) => t.id === id);
      if (idx === -1) {
        return NextResponse.json({ success: false, error: '교재를 찾을 수 없습니다.' }, { status: 404 });
      }

      const prev = publishedTextbooks[idx];
      let nextUnits = prev.units;
      let nextItems = prev.items;

      if (Array.isArray(rawUnits)) {
        const normalized = normalizePublishedTreeAndItems(
          id,
          rawUnits,
          Array.isArray(rawItems) ? rawItems : prev.items
        );
        nextUnits = normalized.units;
        nextItems = normalized.items;
      }

      const updatedBook: PublishedTextbook = {
        ...prev,
        title: title !== undefined ? String(title).trim() : prev.title,
        description: description !== undefined ? String(description).trim() : prev.description,
        grade_tag: grade_tag !== undefined ? String(grade_tag) : prev.grade_tag,
        publish_mode: publish_mode || prev.publish_mode,
        source_books: Array.isArray(source_books) ? source_books : prev.source_books,
        units: nextUnits,
        items: nextItems,
        max_depth: getMaxDepthOfUnits(nextUnits),
        updated_at: new Date().toISOString(),
      };

      const nextList = [...publishedTextbooks];
      nextList[idx] = updatedBook;
      await savePublishedTextbooks(nextList);

      return NextResponse.json({
        success: true,
        textbook: updatedBook,
        publishedTextbooks: nextList,
      });
    }

    // 3. 생성된 교재 삭제 (배정 내역도 연쇄 삭제)
    if (action === 'delete_published_textbook') {
      const { id } = body;
      if (!id) {
        return NextResponse.json({ success: false, error: '교재 ID가 필요합니다.' }, { status: 400 });
      }

      const nextBooks = publishedTextbooks.filter((t) => t.id !== id);
      const nextAssignments = assignments.filter((a) => a.published_textbook_id !== id);

      await Promise.all([
        savePublishedTextbooks(nextBooks),
        saveTextbookAssignments(nextAssignments),
      ]);

      return NextResponse.json({
        success: true,
        publishedTextbooks: nextBooks,
        assignments: nextAssignments,
      });
    }

    // 4. 학년 무관 학생 배정 동기화 (체크된 학생 목록을 한 번에 저장)
    if (action === 'sync_assignments') {
      const { publishedTextbookId, students: targetStudents, note } = body;
      if (!publishedTextbookId || !Array.isArray(targetStudents)) {
        return NextResponse.json(
          { success: false, error: 'publishedTextbookId와 students 배열이 필요합니다.' },
          { status: 400 }
        );
      }

      const tb = publishedTextbooks.find((t) => t.id === publishedTextbookId);
      if (!tb) {
        return NextResponse.json({ success: false, error: '배정할 교재를 찾을 수 없습니다.' }, { status: 404 });
      }

      const otherAssignments = assignments.filter(
        (a) => a.published_textbook_id !== publishedTextbookId
      );
      const existingByStudent = new Map(
        assignments
          .filter((a) => a.published_textbook_id === publishedTextbookId)
          .map((a) => [a.student_id, a])
      );

      const now = new Date().toISOString();
      const seenStudentIds = new Set<string>();
      const syncedForBook: TextbookAssignment[] = [];

      for (const stu of targetStudents) {
        if (!stu?.id || seenStudentIds.has(stu.id)) continue;
        seenStudentIds.add(stu.id);
        const prev = existingByStudent.get(stu.id);
        syncedForBook.push(
          prev
            ? {
                ...prev,
                student_name: stu.name || prev.student_name,
                student_grade: stu.grade || prev.student_grade,
                note: note !== undefined ? note : prev.note,
              }
            : {
                id: `tba_${Date.now()}_${syncedForBook.length}_${Math.random().toString(36).substring(2, 6)}`,
                published_textbook_id: publishedTextbookId,
                student_id: stu.id,
                student_name: stu.name || '학생',
                student_grade: stu.grade || '미지정',
                assigned_by: auth.session?.adminName || '선생님',
                assigned_at: now,
                note: note || '',
              }
        );
      }

      const nextAssignments = [...otherAssignments, ...syncedForBook];
      await saveTextbookAssignments(nextAssignments);

      return NextResponse.json({
        success: true,
        assignments: nextAssignments,
        assignedCount: syncedForBook.length,
      });
    }

    // 5. 개별 학생 배정 해제
    if (action === 'unassign_student') {
      const { publishedTextbookId, studentId } = body;
      if (!publishedTextbookId || !studentId) {
        return NextResponse.json(
          { success: false, error: 'publishedTextbookId와 studentId가 필요합니다.' },
          { status: 400 }
        );
      }

      const nextAssignments = assignments.filter(
        (a) => !(a.published_textbook_id === publishedTextbookId && a.student_id === studentId)
      );
      await saveTextbookAssignments(nextAssignments);

      return NextResponse.json({ success: true, assignments: nextAssignments });
    }

    return NextResponse.json({ success: false, error: '지원하지 않는 action입니다.' }, { status: 400 });
  } catch (error: any) {
    console.error('Published textbook POST error:', error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
