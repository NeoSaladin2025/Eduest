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
import { getStudentLedgerForTeacherDb } from '@/lib/studentQuestionLedger';
import { requireAnyMenuPermission, requireMenuPermission } from '@/lib/teacherPermissionServer';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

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

      if (node.id) oldIdToNewId.set(node.id, newId);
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

function mapBookRow(row: any, includeItems: boolean): PublishedTextbook {
  return {
    id: row.id,
    title: row.title,
    description: row.description || '',
    grade_tag: row.grade_tag || '공통',
    publish_mode: (row.publish_mode || 'selective') as PublishedTextbookMode,
    source_books: Array.isArray(row.source_books) ? row.source_books : [],
    units: Array.isArray(row.units) ? row.units : [],
    items: includeItems && Array.isArray(row.items) ? row.items : [],
    unit_count: typeof row.unit_count === 'number' ? row.unit_count : (row.units?.length || 0),
    item_count:
      typeof row.item_count === 'number'
        ? row.item_count
        : Array.isArray(row.items)
        ? row.items.length
        : 0,
    max_depth: typeof row.max_depth === 'number' ? row.max_depth : 2,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

// GET:
// 1. ?mode=teacher_analytics_init -> 교사 분석 화면 초기 명단+배정 요약 (초경량, items 없음)
// 2. ?mode=teacher_analytics&studentId=...&since=... -> 특정 학생 배정 교재 + 통합 원장 (since 변경분 없으면 upToDate)
// 3. ?bookId=... -> 단일 교재 상세(items 포함)
// 4. ?studentId=... -> 학생 포털 '내 교재'용 배정 교재
// 5. 기본 -> 교사용 '교재 생성 및 배정' 목록 (items 제외 요약 + 배정 + 학생 명단)
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const mode = searchParams.get('mode');
    const studentId = searchParams.get('studentId');
    const bookId = searchParams.get('bookId');
    const since = searchParams.get('since');

    // 1. 교사 분석 화면 초기화 (학생 명단 + 교재 배정 요약)
    if (mode === 'teacher_analytics_init') {
      const auth = await requireMenuPermission('textbookanalytics', 'read');
      if (!auth.ok) return auth.response;

      const [{ data: stuRows }, { data: assignRows }] = await Promise.all([
        supabase
          .from('students')
          .select('id, name, grade')
          .order('grade', { ascending: true })
          .order('name', { ascending: true }),
        supabase
          .from('textbook_assignments')
          .select('id, published_textbook_id, student_id, student_name, student_grade, assigned_at'),
      ]);

      return NextResponse.json({
        success: true,
        students: (stuRows || []).map((s: any) => ({
          id: s.id,
          name: s.name,
          grade: s.grade || '미지정',
        })),
        assignments: assignRows || [],
      });
    }

    // 2. 교사 학생별 교재 분석 조회 (로컬 캐시 최신화 지원)
    if (mode === 'teacher_analytics' && studentId) {
      const auth = await requireMenuPermission('textbookanalytics', 'read');
      if (!auth.ok) return auth.response;

      const [{ data: assignRows, error: aErr }, ledgerResult] = await Promise.all([
        supabase
          .from('textbook_assignments')
          .select('*')
          .eq('student_id', studentId)
          .order('assigned_at', { ascending: false }),
        getStudentLedgerForTeacherDb(studentId, since),
      ]);

      if (aErr) throw new Error(`배정 목록 조회 실패: ${aErr.message}`);

      const bookIds = Array.from(
        new Set((assignRows || []).map((a: any) => a.published_textbook_id).filter(Boolean))
      );

      let books: PublishedTextbook[] = [];
      if (bookIds.length > 0) {
        const { data: bookRows, error: bErr } = await supabase
          .from('published_textbooks')
          .select('*')
          .in('id', bookIds)
          .order('created_at', { ascending: false });
        if (bErr) throw new Error(`교재 상세 조회 실패: ${bErr.message}`);
        books = (bookRows || []).map((r: any) => mapBookRow(r, true));
      }

      return NextResponse.json({
        success: true,
        textbooks: books,
        assignments: assignRows || [],
        ledger: ledgerResult,
        syncedAt: new Date().toISOString(),
      });
    }

    // 3. 단일 교재 전체(items 포함) 조회
    if (bookId) {
      const auth = await requireAnyMenuPermission([
        { menuId: 'textbookpubmgr', required: 'read' },
        { menuId: 'textbookanalytics', required: 'read' },
      ]);
      if (!auth.ok) return auth.response;

      const { data: row, error } = await supabase
        .from('published_textbooks')
        .select('*')
        .eq('id', bookId)
        .maybeSingle();

      if (error) throw new Error(`교재 단건 조회 실패: ${error.message}`);
      if (!row) {
        return NextResponse.json({ success: false, error: '교재를 찾을 수 없습니다.' }, { status: 404 });
      }
      return NextResponse.json({ success: true, textbook: mapBookRow(row, true) });
    }

    // 4. 학생 포털 '내 교재' (ON일 때만 사용)
    if (studentId) {
      const { data: assignRows, error: aErr } = await supabase
        .from('textbook_assignments')
        .select('*')
        .eq('student_id', studentId)
        .order('assigned_at', { ascending: false });

      if (aErr) throw new Error(`학생 배정 조회 실패: ${aErr.message}`);

      const assignMap = new Map<string, TextbookAssignment>();
      (assignRows || []).forEach((a: any) => {
        assignMap.set(a.published_textbook_id, a as TextbookAssignment);
      });
      const bookIds = Array.from(assignMap.keys());
      if (bookIds.length === 0) {
        return NextResponse.json({ success: true, textbooks: [] });
      }

      const { data: bookRows, error: bErr } = await supabase
        .from('published_textbooks')
        .select('*')
        .in('id', bookIds);
      if (bErr) throw new Error(`학생 교재 조회 실패: ${bErr.message}`);

      const myBooks = (bookRows || [])
        .map((r: any) => ({
          ...mapBookRow(r, true),
          assignment: assignMap.get(r.id),
        }))
        .sort((a, b) =>
          (b.assignment?.assigned_at || '').localeCompare(a.assignment?.assigned_at || '')
        );

      return NextResponse.json({ success: true, textbooks: myBooks });
    }

    // 5. 기본 교사용 '교재 생성 및 배정' (경량 요약 목록 + 배정 + 학생)
    const auth = await requireAnyMenuPermission([
      { menuId: 'textbookpubmgr', required: 'read' },
      { menuId: 'textbookanalytics', required: 'read' },
    ]);
    if (!auth.ok) return auth.response;

    const includeItems = searchParams.get('includeItems') === '1';
    const bookSelect = includeItems
      ? '*'
      : 'id, title, description, grade_tag, publish_mode, source_books, units, unit_count, item_count, max_depth, created_at, updated_at';

    const [{ data: bookRows, error: bErr }, { data: assignRows, error: aErr }, { data: stuRows }] =
      await Promise.all([
        supabase
          .from('published_textbooks')
          .select(bookSelect)
          .order('created_at', { ascending: false }),
        supabase
          .from('textbook_assignments')
          .select('*')
          .order('assigned_at', { ascending: false }),
        supabase
          .from('students')
          .select('id, name, grade')
          .order('grade', { ascending: true })
          .order('name', { ascending: true }),
      ]);

    if (bErr) throw new Error(`교재 목록 조회 실패: ${bErr.message}`);
    if (aErr) throw new Error(`배정 목록 조회 실패: ${aErr.message}`);

    const students: SimpleStudentOption[] = (stuRows || []).map((s: any) => ({
      id: s.id,
      name: s.name,
      grade: s.grade || '미지정',
    }));

    return NextResponse.json({
      success: true,
      publishedTextbooks: (bookRows || []).map((r: any) => mapBookRow(r, includeItems)),
      assignments: assignRows || [],
      students,
    });
  } catch (error: any) {
    console.error('Published textbook GET error:', error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

// POST: 정규화 테이블 CRUD (실전 교재 생성/수정/삭제 + 학년 무관 배정)
export async function POST(req: NextRequest) {
  try {
    const auth = await requireMenuPermission('textbookpubmgr', 'write');
    if (!auth.ok) return auth.response;

    const body = await req.json();
    const { action } = body;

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
      const rowToInsert = {
        id: publishedId,
        title: String(title).trim(),
        description: description ? String(description).trim() : '',
        grade_tag: grade_tag ? String(grade_tag) : sourceBooksClean[0]?.grade || '공통',
        publish_mode: resolvedMode,
        source_books: sourceBooksClean,
        units,
        items,
        unit_count: units.length,
        item_count: items.length,
        max_depth: getMaxDepthOfUnits(units),
        created_at: now,
        updated_at: now,
      };

      const { error } = await supabase.from('published_textbooks').insert(rowToInsert);
      if (error) throw new Error(`교재 생성 실패: ${error.message}`);

      return NextResponse.json({
        success: true,
        textbook: mapBookRow(rowToInsert, true),
      });
    }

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

      const { data: prev, error: fErr } = await supabase
        .from('published_textbooks')
        .select('*')
        .eq('id', id)
        .maybeSingle();

      if (fErr) throw new Error(`교재 조회 실패: ${fErr.message}`);
      if (!prev) {
        return NextResponse.json({ success: false, error: '교재를 찾을 수 없습니다.' }, { status: 404 });
      }

      let nextUnits = prev.units || [];
      let nextItems = prev.items || [];

      if (Array.isArray(rawUnits)) {
        const normalized = normalizePublishedTreeAndItems(
          id,
          rawUnits,
          Array.isArray(rawItems) ? rawItems : prev.items || []
        );
        nextUnits = normalized.units;
        nextItems = normalized.items;
      }

      const now = new Date().toISOString();
      const patch = {
        title: title !== undefined ? String(title).trim() : prev.title,
        description: description !== undefined ? String(description).trim() : prev.description,
        grade_tag: grade_tag !== undefined ? String(grade_tag) : prev.grade_tag,
        publish_mode: publish_mode || prev.publish_mode,
        source_books: Array.isArray(source_books) ? source_books : prev.source_books,
        units: nextUnits,
        items: nextItems,
        unit_count: nextUnits.length,
        item_count: nextItems.length,
        max_depth: getMaxDepthOfUnits(nextUnits),
        updated_at: now,
      };

      const { data: updatedRow, error: uErr } = await supabase
        .from('published_textbooks')
        .update(patch)
        .eq('id', id)
        .select('*')
        .single();

      if (uErr) throw new Error(`교재 수정 실패: ${uErr.message}`);

      return NextResponse.json({
        success: true,
        textbook: mapBookRow(updatedRow, true),
      });
    }

    if (action === 'delete_published_textbook') {
      const { id } = body;
      if (!id) {
        return NextResponse.json({ success: false, error: '교재 ID가 필요합니다.' }, { status: 400 });
      }

      const { error } = await supabase.from('published_textbooks').delete().eq('id', id);
      if (error) throw new Error(`교재 삭제 실패: ${error.message}`);

      return NextResponse.json({ success: true });
    }

    if (action === 'sync_assignments') {
      const { publishedTextbookId, students: targetStudents, note } = body;
      if (!publishedTextbookId || !Array.isArray(targetStudents)) {
        return NextResponse.json(
          { success: false, error: 'publishedTextbookId와 students 배열이 필요합니다.' },
          { status: 400 }
        );
      }

      const { data: existingForBook } = await supabase
        .from('textbook_assignments')
        .select('*')
        .eq('published_textbook_id', publishedTextbookId);

      const existingMap = new Map<string, any>();
      (existingForBook || []).forEach((a: any) => existingMap.set(a.student_id, a));

      const targetIdSet = new Set<string>();
      const upserts: any[] = [];
      const now = new Date().toISOString();

      for (const stu of targetStudents) {
        if (!stu?.id || targetIdSet.has(stu.id)) continue;
        targetIdSet.add(stu.id);
        const prev = existingMap.get(stu.id);
        upserts.push(
          prev
            ? {
                ...prev,
                student_name: stu.name || prev.student_name,
                student_grade: stu.grade || prev.student_grade,
                note: note !== undefined ? note : prev.note,
              }
            : {
                id: `tba_${Date.now()}_${upserts.length}_${Math.random().toString(36).substring(2, 6)}`,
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

      const toDeleteIds = (existingForBook || [])
        .filter((a: any) => !targetIdSet.has(a.student_id))
        .map((a: any) => a.id);

      if (toDeleteIds.length > 0) {
        const { error: dErr } = await supabase
          .from('textbook_assignments')
          .delete()
          .in('id', toDeleteIds);
        if (dErr) throw new Error(`배정 해제 실패: ${dErr.message}`);
      }

      if (upserts.length > 0) {
        const { error: uErr } = await supabase
          .from('textbook_assignments')
          .upsert(upserts, { onConflict: 'published_textbook_id,student_id' });
        if (uErr) throw new Error(`배정 저장 실패: ${uErr.message}`);
      }

      const { data: allAssignments } = await supabase
        .from('textbook_assignments')
        .select('*')
        .order('assigned_at', { ascending: false });

      return NextResponse.json({
        success: true,
        assignments: allAssignments || [],
        assignedCount: upserts.length,
      });
    }

    if (action === 'unassign_student') {
      const { publishedTextbookId, studentId } = body;
      if (!publishedTextbookId || !studentId) {
        return NextResponse.json(
          { success: false, error: 'publishedTextbookId와 studentId가 필요합니다.' },
          { status: 400 }
        );
      }

      const { error } = await supabase
        .from('textbook_assignments')
        .delete()
        .eq('published_textbook_id', publishedTextbookId)
        .eq('student_id', studentId);

      if (error) throw new Error(`배정 해제 실패: ${error.message}`);

      const { data: allAssignments } = await supabase
        .from('textbook_assignments')
        .select('*')
        .order('assigned_at', { ascending: false });

      return NextResponse.json({ success: true, assignments: allAssignments || [] });
    }

    return NextResponse.json({ success: false, error: '지원하지 않는 action입니다.' }, { status: 400 });
  } catch (error: any) {
    console.error('Published textbook POST error:', error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
