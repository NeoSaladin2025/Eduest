import { createClient } from "@supabase/supabase-js";
import { NextRequest, NextResponse } from "next/server";
import {
  Textbook,
  MajorUnit,
  TextbookItem,
  TextbookUnit,
} from "@/lib/textbookTypes";
import {
  addChildUnitInTree,
  collectDescendantUnitIds,
  deleteUnitInTree,
  findUnitById,
  findUnitPath,
  getItemResolvedUnitId,
  getMaxDepthOfUnits,
  moveUnitInTree,
  normalizeTextbookUnits,
  recomputeUnitCodes,
  renameUnitInTree,
  toLegacyMajorUnits,
} from "@/lib/textbookTreeUtils";
import {
  autoDraftUnitsToIncoming,
  computeAdditiveTreeUpsert,
} from "@/lib/textbookDiffUtils";
import { cascadeUpsertFullPublishedBooksForSourceBook } from "@/lib/publishedTextbookSyncServer";
import { hasWriteAccess } from "@/lib/teacherPermissions";
import { requireAnyMenuPermission, requireMenuPermission } from "@/lib/teacherPermissionServer";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

const TEXTBOOKS_RECORD_DRIVE_ID = "textbook_builder_list_data";
const TEXTBOOK_ITEMS_RECORD_DRIVE_ID = "textbook_builder_items_data";

function syncBookUnits(tb: Textbook, units: TextbookUnit[]): Textbook {
  const normalized = recomputeUnitCodes(units);
  return {
    ...tb,
    units: normalized,
    major_units: toLegacyMajorUnits(tb.id, normalized),
    max_depth: getMaxDepthOfUnits(normalized),
    updated_at: new Date().toISOString(),
  };
}

function makeUnitId(prefix: string = "unit"): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
}

// 헬퍼: 교재 목록 로드
async function getTextbooks(): Promise<Textbook[]> {
  const { data } = await supabase
    .from("exam_library")
    .select("file_data")
    .eq("drive_id", TEXTBOOKS_RECORD_DRIVE_ID)
    .maybeSingle();

  if (!data?.file_data) return [];
  try {
    const parsed = JSON.parse(data.file_data);
    return Array.isArray(parsed.textbooks) ? parsed.textbooks : [];
  } catch {
    return [];
  }
}

// 헬퍼: 교재 목록 저장
async function saveTextbooks(textbooks: Textbook[]) {
  const jsonString = JSON.stringify({
    textbooks,
    updated_at: new Date().toISOString(),
  });

  const { error } = await supabase.from("exam_library").upsert(
    {
      drive_id: TEXTBOOKS_RECORD_DRIVE_ID,
      name: "textbook_builder_list.json",
      type: "file",
      grade: "공통",
      file_data: jsonString,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "drive_id" }
  );

  if (error) throw new Error(`교재 목록 저장 실패: ${error.message}`);
}

// 헬퍼: 교재 수록 문항 목록 로드
async function getTextbookItems(): Promise<TextbookItem[]> {
  const { data } = await supabase
    .from("exam_library")
    .select("file_data")
    .eq("drive_id", TEXTBOOK_ITEMS_RECORD_DRIVE_ID)
    .maybeSingle();

  if (!data?.file_data) return [];
  try {
    const parsed = JSON.parse(data.file_data);
    return Array.isArray(parsed.items) ? parsed.items : [];
  } catch {
    return [];
  }
}

// 헬퍼: 교재 수록 문항 목록 저장
async function saveTextbookItems(items: TextbookItem[]) {
  const jsonString = JSON.stringify({
    items,
    updated_at: new Date().toISOString(),
  });

  const { error } = await supabase.from("exam_library").upsert(
    {
      drive_id: TEXTBOOK_ITEMS_RECORD_DRIVE_ID,
      name: "textbook_builder_items.json",
      type: "file",
      grade: "공통",
      file_data: jsonString,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "drive_id" }
  );

  if (error) throw new Error(`교재 문항 저장 실패: ${error.message}`);
}

function enrichUnitsWithCounts(
  units: TextbookUnit[],
  itemCountByUnitId: Map<string, number>
): TextbookUnit[] {
  return units.map((u) => {
    const children = enrichUnitsWithCounts(u.children || [], itemCountByUnitId);
    const directItemCount = itemCountByUnitId.get(u.id) || 0;
    const childTotal = children.reduce((sum, c) => sum + (c.totalItemCount || 0), 0);
    return {
      ...u,
      children,
      directItemCount,
      totalItemCount: directItemCount + childTotal,
    };
  });
}

// GET: 교재 목록 및 아이템 조회 (학년 필터 지원)
export async function GET(req: NextRequest) {
  try {
    const auth = await requireAnyMenuPermission([
      { menuId: "textbookdatamgr", required: "read" },
      { menuId: "textbookpubmgr", required: "read" },
    ]);
    if (!auth.ok) return auth.response;

    const { searchParams } = new URL(req.url);
    const grade = searchParams.get("grade"); // 'ALL' or '중2', etc.

    let textbooks = await getTextbooks();
    let items = await getTextbookItems();

    if (grade && grade !== "ALL") {
      textbooks = textbooks.filter((tb) => tb.grade === grade);
      items = items.filter((item) => item.grade === grade);
    }

    // 각 교재 및 N단계 단원별 문항 수 집계
    const enrichedTextbooks = textbooks.map((tb) => {
      const tbItems = items.filter((i) => i.textbook_id === tb.id);
      const countMap = new Map<string, number>();
      tbItems.forEach((item) => {
        const uid = getItemResolvedUnitId(item);
        countMap.set(uid, (countMap.get(uid) || 0) + 1);
      });

      const normalizedUnits = normalizeTextbookUnits(tb);
      const enrichedUnits = enrichUnitsWithCounts(normalizedUnits, countMap);

      return {
        ...tb,
        units: enrichedUnits,
        max_depth: tb.max_depth || getMaxDepthOfUnits(enrichedUnits),
        totalItemCount: tbItems.length,
        major_units: (tb.major_units || []).map((maj) => {
          const majItems = tbItems.filter((i) => i.major_unit_id === maj.id);
          return {
            ...maj,
            itemCount: majItems.length,
            minor_units: (maj.minor_units || []).map((min) => {
              const minItems = majItems.filter((i) => i.minor_unit_id === min.id);
              return {
                ...min,
                itemCount: minItems.length,
              };
            }),
          };
        }),
      };
    });

    return NextResponse.json({
      success: true,
      textbooks: enrichedTextbooks,
      items,
    });
  } catch (error: any) {
    console.error("Textbook GET error:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

// POST: 교재, 단원(1~N단) CRUD, 자동 생성 및 문항 조작
export async function POST(req: NextRequest) {
  try {
    const auth = await requireMenuPermission("textbookdatamgr", "write");
    if (!auth.ok) return auth.response;

    const body = await req.json();
    const { action } = body;

    const textbooks = await getTextbooks();
    const items = await getTextbookItems();

    // 1. 새 교재 생성 (수동 빈 교재)
    if (action === "create_textbook") {
      const { name, grade, description, color_theme, initial_units } = body;
      if (!name || !name.trim()) {
        return NextResponse.json({ success: false, error: "교재명을 입력해주세요." }, { status: 400 });
      }

      const textbookId = `tb_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;

      let initialTree: TextbookUnit[] = [];
      if (Array.isArray(initial_units) && initial_units.length > 0) {
        initialTree = initial_units.map((maj: any, majIdx: number) => {
          const majId = makeUnitId("maj");
          const children: TextbookUnit[] = Array.isArray(maj.minor_units)
            ? maj.minor_units.map((min: any, minIdx: number) => ({
                id: makeUnitId("min"),
                textbook_id: textbookId,
                parent_id: majId,
                name: (min.name || `소단원 ${minIdx + 1}`).trim(),
                depth: 2,
                code: `${majIdx + 1}.${minIdx + 1}`,
                order_index: minIdx + 1,
                children: [],
              }))
            : [];

          return {
            id: majId,
            textbook_id: textbookId,
            parent_id: null,
            name: (maj.name || `대단원 ${majIdx + 1}`).trim(),
            depth: 1,
            code: `${majIdx + 1}`,
            order_index: majIdx + 1,
            children,
          };
        });
      } else {
        const defaultMajId = makeUnitId("maj");
        initialTree = [
          {
            id: defaultMajId,
            textbook_id: textbookId,
            parent_id: null,
            name: "Ⅰ. 제 1단원",
            depth: 1,
            code: "1",
            order_index: 1,
            children: [
              {
                id: makeUnitId("min"),
                textbook_id: textbookId,
                parent_id: defaultMajId,
                name: "01. 첫 번째 단원",
                depth: 2,
                code: "1.1",
                order_index: 1,
                children: [],
              },
            ],
          },
        ];
      }

      const newTextbook: Textbook = syncBookUnits(
        {
          id: textbookId,
          name: name.trim(),
          grade: grade || "중2",
          description: description?.trim() || "",
          color_theme: color_theme || "indigo",
          build_mode: "manual",
          major_units: [],
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
        initialTree
      );

      const updatedTextbooks = [...textbooks, newTextbook];
      await saveTextbooks(updatedTextbooks);

      return NextResponse.json({
        success: true,
        textbook: newTextbook,
        textbooks: updatedTextbooks,
      });
    }

    // 1-B. 원천 폴더 구조 분석 결과로부터 새 교재 DB 일괄 자동 생성
    if (action === "create_textbook_from_tree") {
      const {
        name,
        grade,
        description,
        sourceRootFolderId,
        sourceRootFolderName,
        units: draftUnits,
      } = body;

      if (!name || !name.trim()) {
        return NextResponse.json({ success: false, error: "교재명을 입력해주세요." }, { status: 400 });
      }
      if (!Array.isArray(draftUnits) || draftUnits.length === 0) {
        return NextResponse.json({ success: false, error: "자동 생성할 단원 구조가 없습니다." }, { status: 400 });
      }

      const textbookId = `tb_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
      const createdItems: TextbookItem[] = [];
      let totalUnitCount = 0;

      function convertDraftNodes(
        nodes: any[],
        parentId: string | null,
        depth: number,
        codePrefix: string,
        ancestorMajorId: string | null,
        ancestorDepth2Id: string | null
      ): TextbookUnit[] {
        return nodes.map((node, idx) => {
          const order = idx + 1;
          const code = codePrefix ? `${codePrefix}.${order}` : `${order}`;
          const unitId = makeUnitId(`u${depth}`);
          totalUnitCount += 1;

          const resolvedMajorId = depth === 1 ? unitId : ancestorMajorId || unitId;
          const resolvedMinorId = depth === 2 ? unitId : ancestorDepth2Id || unitId;

          if (Array.isArray(node.items) && node.items.length > 0) {
            node.items.forEach((raw: any, itemIdx: number) => {
              createdItems.push({
                id: `tbi_${Date.now()}_${createdItems.length}_${Math.random().toString(36).substring(2, 6)}`,
                textbook_id: textbookId,
                unit_id: unitId,
                unit_code: code,
                major_unit_id: resolvedMajorId,
                minor_unit_id: resolvedMinorId,
                grade: grade || "고1",
                drive_id: raw.drive_id,
                name: raw.name,
                display_name: raw.display_name || null,
                folder_name: raw.folder_name || null,
                folder_path: raw.folder_path || null,
                folder_id: raw.folder_id || null,
                question_number: raw.question_number ?? null,
                question_image_drive_id: raw.question_image_drive_id || null,
                order_index: itemIdx + 1,
                added_at: new Date().toISOString(),
              });
            });
          }

          const children = Array.isArray(node.children) && node.children.length > 0
            ? convertDraftNodes(
                node.children,
                unitId,
                depth + 1,
                code,
                resolvedMajorId,
                depth === 2 ? unitId : ancestorDepth2Id
              )
            : [];

          return {
            id: unitId,
            textbook_id: textbookId,
            parent_id: parentId,
            name: (node.name || `단원 ${order}`).trim(),
            depth,
            code,
            order_index: order,
            source_folder_id: node.sourceFolderId || null,
            children,
          };
        });
      }

      const builtUnits = convertDraftNodes(draftUnits, null, 1, "", null, null);
      const newTextbook: Textbook = syncBookUnits(
        {
          id: textbookId,
          name: name.trim(),
          grade: grade || "고1",
          description: description?.trim() || "",
          color_theme: "indigo",
          build_mode: "auto",
          source_root_folder_id: sourceRootFolderId || null,
          source_root_folder_name: sourceRootFolderName || null,
          major_units: [],
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
        builtUnits
      );

      const updatedTextbooks = [...textbooks, newTextbook];
      const updatedItems = [...items, ...createdItems];

      await saveTextbooks(updatedTextbooks);
      await saveTextbookItems(updatedItems);

      return NextResponse.json({
        success: true,
        textbook: newTextbook,
        unitCount: totalUnitCount,
        addedItemCount: createdItems.length,
      });
    }

    // 1-B. 기존 교재 DB에 원천 폴더 트리 자동 비교 후 증분 업서트 (신규 단원/신규 문항만 추가)
    if (action === "upsert_textbook_from_tree") {
      const {
        textbookId,
        sourceRootFolderId,
        sourceRootFolderName,
        units: draftUnits,
        cascadeFullPublished = true,
      } = body;

      if (!textbookId) {
        return NextResponse.json({ success: false, error: "대상 교재 DB ID가 필요합니다." }, { status: 400 });
      }
      if (!Array.isArray(draftUnits) || draftUnits.length === 0) {
        return NextResponse.json({ success: false, error: "비교할 단원 구조가 없습니다." }, { status: 400 });
      }

      const targetBook = textbooks.find((tb) => tb.id === textbookId);
      if (!targetBook) {
        return NextResponse.json({ success: false, error: "기존 교재 DB를 찾을 수 없습니다." }, { status: 404 });
      }

      const existingUnits = normalizeTextbookUnits(targetBook);
      const bookItems = items.filter((i) => i.textbook_id === textbookId);
      const otherItems = items.filter((i) => i.textbook_id !== textbookId);
      const incomingUnits = autoDraftUnitsToIncoming(draftUnits);
      const now = new Date().toISOString();

      const mergeResult = computeAdditiveTreeUpsert<TextbookItem>({
        textbookId,
        existingUnits,
        existingItems: bookItems,
        incomingUnits,
        getItemUnitId: getItemResolvedUnitId,
        makeUnitId: (depth) => makeUnitId(`u${depth}`),
        buildNewItem: (raw, ctx) => ({
          id: `tbi_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
          textbook_id: textbookId,
          unit_id: ctx.unitId,
          unit_code: ctx.unitCode,
          major_unit_id: ctx.majorUnitId,
          minor_unit_id: ctx.minorUnitId,
          grade: targetBook.grade || "고1",
          drive_id: raw.drive_id,
          name: raw.name,
          display_name: raw.display_name || null,
          folder_name: raw.folder_name || null,
          folder_path: raw.folder_path || null,
          folder_id: raw.folder_id || null,
          question_number: raw.question_number ?? null,
          question_image_drive_id: raw.question_image_drive_id || null,
          order_index: ctx.orderIndex,
          added_at: now,
        }),
        refreshItemLocation: (existing, ctx, incomingMatch) => {
          const nextImg = incomingMatch?.question_image_drive_id || existing.question_image_drive_id || null;
          const nextDisplay = incomingMatch?.display_name ?? existing.display_name ?? null;
          const nextPath = incomingMatch?.folder_path ?? existing.folder_path ?? null;
          const metaChanged =
            nextImg !== (existing.question_image_drive_id || null) ||
            nextDisplay !== (existing.display_name ?? null) ||
            nextPath !== (existing.folder_path ?? null);
          return {
            item: {
              ...existing,
              unit_id: ctx.unitId,
              unit_code: ctx.unitCode,
              major_unit_id: ctx.majorUnitId,
              minor_unit_id: ctx.minorUnitId,
              order_index: ctx.orderIndex,
              question_image_drive_id: nextImg,
              display_name: nextDisplay,
              folder_path: nextPath,
            },
            metaChanged,
          };
        },
      });

      const updatedBook = syncBookUnits(
        {
          ...targetBook,
          source_root_folder_id: targetBook.source_root_folder_id || sourceRootFolderId || null,
          source_root_folder_name: targetBook.source_root_folder_name || sourceRootFolderName || null,
        },
        mergeResult.mergedUnits
      );

      const updatedTextbooks = textbooks.map((tb) => (tb.id === textbookId ? updatedBook : tb));
      const updatedItems = [...otherItems, ...mergeResult.mergedItems];

      await saveTextbooks(updatedTextbooks);
      await saveTextbookItems(updatedItems);

      let cascadeResult: {
        cascadedBooks: any[];
        cascadedSummaries: any[];
        skippedNonFullBooks: Array<{ id: string; title: string; publish_mode: string }>;
      } = { cascadedBooks: [], cascadedSummaries: [], skippedNonFullBooks: [] };
      let cascadeSkippedNoPermission = false;

      if (cascadeFullPublished) {
        if (hasWriteAccess(auth.permissions.textbookpubmgr)) {
          cascadeResult = await cascadeUpsertFullPublishedBooksForSourceBook({
            sourceBook: updatedBook,
            sourceBookItems: mergeResult.mergedItems,
          });
        } else {
          cascadeSkippedNoPermission = true;
        }
      }

      return NextResponse.json({
        success: true,
        textbook: updatedBook,
        addedUnitsCount: mergeResult.addedUnitsCount,
        matchedUnitsCount: mergeResult.matchedUnitsCount,
        addedItemCount: mergeResult.addedItems.length,
        skippedExistingCount: mergeResult.skippedExistingCount,
        updatedMetaCount: mergeResult.updatedMetaCount,
        totalItemCount: mergeResult.mergedItems.length,
        cascadedPublishedBooks: cascadeResult.cascadedBooks,
        cascadedSummaries: cascadeResult.cascadedSummaries,
        skippedNonFullBooks: cascadeResult.skippedNonFullBooks,
        cascadeSkippedNoPermission,
      });
    }

    // 2. 교재 정보 수정
    if (action === "update_textbook") {
      const { textbookId, name, grade, description, color_theme } = body;
      if (!textbookId || !name || !name.trim()) {
        return NextResponse.json({ success: false, error: "교재 ID와 교재명이 필요합니다." }, { status: 400 });
      }

      const idx = textbooks.findIndex((t) => t.id === textbookId);
      if (idx === -1) {
        return NextResponse.json({ success: false, error: "교재를 찾을 수 없습니다." }, { status: 404 });
      }

      textbooks[idx] = {
        ...textbooks[idx],
        name: name.trim(),
        grade: grade || textbooks[idx].grade,
        description: description !== undefined ? description.trim() : textbooks[idx].description,
        color_theme: color_theme || textbooks[idx].color_theme,
        updated_at: new Date().toISOString(),
      };

      if (grade && grade !== items.find((i) => i.textbook_id === textbookId)?.grade) {
        const updatedItems = items.map((i) => (i.textbook_id === textbookId ? { ...i, grade } : i));
        await saveTextbookItems(updatedItems);
      }

      await saveTextbooks(textbooks);
      return NextResponse.json({ success: true, textbook: textbooks[idx], textbooks });
    }

    // 3. 교재 삭제
    if (action === "delete_textbook") {
      const { textbookId } = body;
      if (!textbookId) {
        return NextResponse.json({ success: false, error: "textbookId가 필요합니다." }, { status: 400 });
      }

      const updatedTextbooks = textbooks.filter((t) => t.id !== textbookId);
      const updatedItems = items.filter((i) => i.textbook_id !== textbookId);

      await saveTextbooks(updatedTextbooks);
      await saveTextbookItems(updatedItems);

      return NextResponse.json({ success: true, textbooks: updatedTextbooks, items: updatedItems });
    }

    // ── N단계 범용 단원 CRUD (add_unit / update_unit / delete_unit / move_unit) ──
    if (action === "add_unit") {
      const { textbookId, parentUnitId, name } = body;
      if (!textbookId || !name || !name.trim()) {
        return NextResponse.json({ success: false, error: "textbookId와 name이 필요합니다." }, { status: 400 });
      }
      const tbIdx = textbooks.findIndex((t) => t.id === textbookId);
      if (tbIdx === -1) return NextResponse.json({ success: false, error: "교재를 찾을 수 없습니다." }, { status: 404 });

      const currentUnits = normalizeTextbookUnits(textbooks[tbIdx]);
      const newUnitId = makeUnitId("unit");
      const newUnit: TextbookUnit = {
        id: newUnitId,
        textbook_id: textbookId,
        parent_id: parentUnitId || null,
        name: name.trim(),
        depth: 1,
        code: "1",
        order_index: 1,
        children: [],
      };

      const nextUnits = addChildUnitInTree(currentUnits, parentUnitId || null, newUnit);
      textbooks[tbIdx] = syncBookUnits(textbooks[tbIdx], nextUnits);
      await saveTextbooks(textbooks);

      const createdUnit = findUnitById(textbooks[tbIdx].units || [], newUnitId);
      return NextResponse.json({ success: true, textbook: textbooks[tbIdx], unit: createdUnit });
    }

    if (action === "update_unit") {
      const { textbookId, unitId, name } = body;
      if (!textbookId || !unitId || !name || !name.trim()) {
        return NextResponse.json({ success: false, error: "textbookId, unitId, name이 필요합니다." }, { status: 400 });
      }
      const tbIdx = textbooks.findIndex((t) => t.id === textbookId);
      if (tbIdx === -1) return NextResponse.json({ success: false, error: "교재를 찾을 수 없습니다." }, { status: 404 });

      const currentUnits = normalizeTextbookUnits(textbooks[tbIdx]);
      const nextUnits = renameUnitInTree(currentUnits, unitId, name.trim());
      textbooks[tbIdx] = syncBookUnits(textbooks[tbIdx], nextUnits);
      await saveTextbooks(textbooks);

      return NextResponse.json({ success: true, textbook: textbooks[tbIdx] });
    }

    if (action === "delete_unit") {
      const { textbookId, unitId } = body;
      if (!textbookId || !unitId) {
        return NextResponse.json({ success: false, error: "textbookId, unitId가 필요합니다." }, { status: 400 });
      }
      const tbIdx = textbooks.findIndex((t) => t.id === textbookId);
      if (tbIdx === -1) return NextResponse.json({ success: false, error: "교재를 찾을 수 없습니다." }, { status: 404 });

      const currentUnits = normalizeTextbookUnits(textbooks[tbIdx]);
      const targetUnit = findUnitById(currentUnits, unitId);
      const removedUnitIds = new Set(targetUnit ? collectDescendantUnitIds(targetUnit) : [unitId]);

      const nextUnits = deleteUnitInTree(currentUnits, unitId);
      textbooks[tbIdx] = syncBookUnits(textbooks[tbIdx], nextUnits);

      const updatedItems = items.filter(
        (i) => !(i.textbook_id === textbookId && removedUnitIds.has(getItemResolvedUnitId(i)))
      );

      await saveTextbooks(textbooks);
      await saveTextbookItems(updatedItems);

      return NextResponse.json({ success: true, textbook: textbooks[tbIdx], items: updatedItems });
    }

    if (action === "move_unit") {
      const { textbookId, unitId, direction } = body;
      if (!textbookId || !unitId || (direction !== "up" && direction !== "down")) {
        return NextResponse.json({ success: false, error: "textbookId, unitId, direction이 필요합니다." }, { status: 400 });
      }
      const tbIdx = textbooks.findIndex((t) => t.id === textbookId);
      if (tbIdx === -1) return NextResponse.json({ success: false, error: "교재를 찾을 수 없습니다." }, { status: 404 });

      const currentUnits = normalizeTextbookUnits(textbooks[tbIdx]);
      const nextUnits = moveUnitInTree(currentUnits, unitId, direction);
      textbooks[tbIdx] = syncBookUnits(textbooks[tbIdx], nextUnits);
      await saveTextbooks(textbooks);

      return NextResponse.json({ success: true, textbook: textbooks[tbIdx] });
    }

    // 4. 레거시 대단원 추가 (하위 호환)
    if (action === "add_major_unit") {
      const { textbookId, name } = body;
      if (!textbookId || !name || !name.trim()) {
        return NextResponse.json({ success: false, error: "교재 ID와 대단원명이 필요합니다." }, { status: 400 });
      }
      const tbIdx = textbooks.findIndex((t) => t.id === textbookId);
      if (tbIdx === -1) return NextResponse.json({ success: false, error: "교재를 찾을 수 없습니다." }, { status: 404 });

      const majId = makeUnitId("maj");
      const minId = makeUnitId("min");
      const currentUnits = normalizeTextbookUnits(textbooks[tbIdx]);
      const newMajorUnit: TextbookUnit = {
        id: majId,
        textbook_id: textbookId,
        parent_id: null,
        name: name.trim(),
        depth: 1,
        code: `${currentUnits.length + 1}`,
        order_index: currentUnits.length + 1,
        children: [
          {
            id: minId,
            textbook_id: textbookId,
            parent_id: majId,
            name: "01. 첫 번째 단원",
            depth: 2,
            code: `${currentUnits.length + 1}.1`,
            order_index: 1,
            children: [],
          },
        ],
      };

      textbooks[tbIdx] = syncBookUnits(textbooks[tbIdx], [...currentUnits, newMajorUnit]);
      await saveTextbooks(textbooks);

      const legacyMaj: MajorUnit = {
        id: majId,
        textbook_id: textbookId,
        name: name.trim(),
        order_index: textbooks[tbIdx].major_units.length,
        minor_units: [
          {
            id: minId,
            major_unit_id: majId,
            name: "01. 첫 번째 단원",
            order_index: 1,
          },
        ],
      };
      return NextResponse.json({ success: true, textbook: textbooks[tbIdx], majorUnit: legacyMaj });
    }

    // 5. 레거시 대단원명 수정
    if (action === "update_major_unit") {
      const { textbookId, majorUnitId, name } = body;
      if (!textbookId || !majorUnitId || !name || !name.trim()) {
        return NextResponse.json({ success: false, error: "textbookId, majorUnitId, name이 필요합니다." }, { status: 400 });
      }
      const tbIdx = textbooks.findIndex((t) => t.id === textbookId);
      if (tbIdx === -1) return NextResponse.json({ success: false, error: "교재를 찾을 수 없습니다." }, { status: 404 });

      const nextUnits = renameUnitInTree(normalizeTextbookUnits(textbooks[tbIdx]), majorUnitId, name.trim());
      textbooks[tbIdx] = syncBookUnits(textbooks[tbIdx], nextUnits);
      await saveTextbooks(textbooks);
      return NextResponse.json({ success: true, textbook: textbooks[tbIdx] });
    }

    // 6. 레거시 대단원 삭제
    if (action === "delete_major_unit") {
      const { textbookId, majorUnitId } = body;
      if (!textbookId || !majorUnitId) {
        return NextResponse.json({ success: false, error: "textbookId와 majorUnitId가 필요합니다." }, { status: 400 });
      }
      const tbIdx = textbooks.findIndex((t) => t.id === textbookId);
      if (tbIdx === -1) return NextResponse.json({ success: false, error: "교재를 찾을 수 없습니다." }, { status: 404 });

      const currentUnits = normalizeTextbookUnits(textbooks[tbIdx]);
      const target = findUnitById(currentUnits, majorUnitId);
      const removedIds = new Set(target ? collectDescendantUnitIds(target) : [majorUnitId]);
      const nextUnits = deleteUnitInTree(currentUnits, majorUnitId);
      textbooks[tbIdx] = syncBookUnits(textbooks[tbIdx], nextUnits);

      const updatedItems = items.filter(
        (i) => !(i.textbook_id === textbookId && (i.major_unit_id === majorUnitId || removedIds.has(getItemResolvedUnitId(i))))
      );

      await saveTextbooks(textbooks);
      await saveTextbookItems(updatedItems);
      return NextResponse.json({ success: true, textbook: textbooks[tbIdx], items: updatedItems });
    }

    // 7. 레거시 대단원 순서 변경
    if (action === "reorder_major_units") {
      const { textbookId, orderedMajorUnitIds } = body;
      if (!textbookId || !Array.isArray(orderedMajorUnitIds)) {
        return NextResponse.json({ success: false, error: "textbookId와 orderedMajorUnitIds가 필요합니다." }, { status: 400 });
      }
      const tbIdx = textbooks.findIndex((t) => t.id === textbookId);
      if (tbIdx === -1) return NextResponse.json({ success: false, error: "교재를 찾을 수 없습니다." }, { status: 404 });

      const currentUnits = normalizeTextbookUnits(textbooks[tbIdx]);
      const unitMap = new Map(currentUnits.map((u) => [u.id, u]));
      const reordered: TextbookUnit[] = [];
      orderedMajorUnitIds.forEach((id: string) => {
        const found = unitMap.get(id);
        if (found) reordered.push(found);
      });

      textbooks[tbIdx] = syncBookUnits(textbooks[tbIdx], reordered);
      await saveTextbooks(textbooks);
      return NextResponse.json({ success: true, textbook: textbooks[tbIdx] });
    }

    // 8. 레거시 소단원 추가
    if (action === "add_minor_unit") {
      const { textbookId, majorUnitId, name } = body;
      if (!textbookId || !majorUnitId || !name || !name.trim()) {
        return NextResponse.json({ success: false, error: "textbookId, majorUnitId, name이 필요합니다." }, { status: 400 });
      }
      const tbIdx = textbooks.findIndex((t) => t.id === textbookId);
      if (tbIdx === -1) return NextResponse.json({ success: false, error: "교재를 찾을 수 없습니다." }, { status: 404 });

      const minId = makeUnitId("min");
      const currentUnits = normalizeTextbookUnits(textbooks[tbIdx]);
      const nextUnits = addChildUnitInTree(currentUnits, majorUnitId, {
        id: minId,
        textbook_id: textbookId,
        parent_id: majorUnitId,
        name: name.trim(),
        depth: 2,
        code: "",
        order_index: 1,
        children: [],
      });
      textbooks[tbIdx] = syncBookUnits(textbooks[tbIdx], nextUnits);
      await saveTextbooks(textbooks);

      return NextResponse.json({
        success: true,
        textbook: textbooks[tbIdx],
        minorUnit: { id: minId, major_unit_id: majorUnitId, name: name.trim(), order_index: 1 },
      });
    }

    // 9. 레거시 소단원명 수정
    if (action === "update_minor_unit") {
      const { textbookId, minorUnitId, name } = body;
      if (!textbookId || !minorUnitId || !name || !name.trim()) {
        return NextResponse.json({ success: false, error: "textbookId, minorUnitId, name이 필요합니다." }, { status: 400 });
      }
      const tbIdx = textbooks.findIndex((t) => t.id === textbookId);
      if (tbIdx === -1) return NextResponse.json({ success: false, error: "교재를 찾을 수 없습니다." }, { status: 404 });

      const nextUnits = renameUnitInTree(normalizeTextbookUnits(textbooks[tbIdx]), minorUnitId, name.trim());
      textbooks[tbIdx] = syncBookUnits(textbooks[tbIdx], nextUnits);
      await saveTextbooks(textbooks);
      return NextResponse.json({ success: true, textbook: textbooks[tbIdx] });
    }

    // 10. 레거시 소단원 삭제
    if (action === "delete_minor_unit") {
      const { textbookId, minorUnitId } = body;
      if (!textbookId || !minorUnitId) {
        return NextResponse.json({ success: false, error: "textbookId, minorUnitId가 필요합니다." }, { status: 400 });
      }
      const tbIdx = textbooks.findIndex((t) => t.id === textbookId);
      if (tbIdx === -1) return NextResponse.json({ success: false, error: "교재를 찾을 수 없습니다." }, { status: 404 });

      const currentUnits = normalizeTextbookUnits(textbooks[tbIdx]);
      const target = findUnitById(currentUnits, minorUnitId);
      const removedIds = new Set(target ? collectDescendantUnitIds(target) : [minorUnitId]);
      const nextUnits = deleteUnitInTree(currentUnits, minorUnitId);
      textbooks[tbIdx] = syncBookUnits(textbooks[tbIdx], nextUnits);

      const updatedItems = items.filter(
        (i) => !(i.textbook_id === textbookId && (i.minor_unit_id === minorUnitId || removedIds.has(getItemResolvedUnitId(i))))
      );

      await saveTextbooks(textbooks);
      await saveTextbookItems(updatedItems);
      return NextResponse.json({ success: true, textbook: textbooks[tbIdx], items: updatedItems });
    }

    // 11. 레거시 소단원 순서 변경
    if (action === "reorder_minor_units") {
      const { textbookId, majorUnitId, orderedMinorUnitIds } = body;
      if (!textbookId || !majorUnitId || !Array.isArray(orderedMinorUnitIds)) {
        return NextResponse.json({ success: false, error: "textbookId, majorUnitId, orderedMinorUnitIds가 필요합니다." }, { status: 400 });
      }
      const tbIdx = textbooks.findIndex((t) => t.id === textbookId);
      if (tbIdx === -1) return NextResponse.json({ success: false, error: "교재를 찾을 수 없습니다." }, { status: 404 });

      const currentUnits = normalizeTextbookUnits(textbooks[tbIdx]);
      const nextUnits = currentUnits.map((u) => {
        if (u.id !== majorUnitId) return u;
        const minMap = new Map((u.children || []).map((c) => [c.id, c]));
        const reorderedChildren: TextbookUnit[] = [];
        orderedMinorUnitIds.forEach((id: string) => {
          const found = minMap.get(id);
          if (found) reorderedChildren.push(found);
        });
        return { ...u, children: reorderedChildren };
      });
      textbooks[tbIdx] = syncBookUnits(textbooks[tbIdx], nextUnits);
      await saveTextbooks(textbooks);
      return NextResponse.json({ success: true, textbook: textbooks[tbIdx] });
    }

    // 12. 단원 내 문항 순서 재배치 (reorder_items)
    if (action === "reorder_items") {
      const { textbookId, unitId, minorUnitId, orderedItemIds } = body;
      const targetUnitId = unitId || minorUnitId;
      if (!textbookId || !targetUnitId || !Array.isArray(orderedItemIds)) {
        return NextResponse.json({ success: false, error: "textbookId, unitId, orderedItemIds가 필요합니다." }, { status: 400 });
      }

      const otherItems = items.filter(
        (i) => !(i.textbook_id === textbookId && getItemResolvedUnitId(i) === targetUnitId)
      );
      const targetItems = items.filter(
        (i) => i.textbook_id === textbookId && getItemResolvedUnitId(i) === targetUnitId
      );
      const itemMap = new Map(targetItems.map((i) => [i.id, i]));

      const reordered: TextbookItem[] = [];
      const seen = new Set<string>();

      orderedItemIds.forEach((id: string, idx: number) => {
        const found = itemMap.get(id);
        if (found) {
          reordered.push({ ...found, order_index: idx + 1 });
          seen.add(id);
        }
      });

      targetItems.forEach((item) => {
        if (!seen.has(item.id)) {
          reordered.push({ ...item, order_index: reordered.length + 1 });
        }
      });

      const updatedItems = [...otherItems, ...reordered];
      await saveTextbookItems(updatedItems);

      return NextResponse.json({ success: true, items: updatedItems });
    }

    // 13. 개별 문항 삭제 (delete_item)
    if (action === "delete_item") {
      const { itemId } = body;
      if (!itemId) {
        return NextResponse.json({ success: false, error: "itemId가 필요합니다." }, { status: 400 });
      }

      const updatedItems = items.filter((i) => i.id !== itemId);
      await saveTextbookItems(updatedItems);

      return NextResponse.json({ success: true, items: updatedItems });
    }

    // 14. 복수 문항 일괄 삭제 (delete_batch_items)
    if (action === "delete_batch_items") {
      const { itemIds } = body;
      if (!Array.isArray(itemIds) || itemIds.length === 0) {
        return NextResponse.json({ success: false, error: "itemIds가 필요합니다." }, { status: 400 });
      }

      const deleteSet = new Set(itemIds);
      const updatedItems = items.filter((i) => !deleteSet.has(i.id));
      await saveTextbookItems(updatedItems);

      return NextResponse.json({ success: true, items: updatedItems, count: itemIds.length });
    }

    // 15. 문항을 다른 단원으로 이동 (move_item)
    if (action === "move_item") {
      const { itemId, targetUnitId, targetMajorUnitId, targetMinorUnitId } = body;
      const destUnitId = targetUnitId || targetMinorUnitId;
      if (!itemId || !destUnitId) {
        return NextResponse.json({ success: false, error: "itemId와 targetUnitId가 필요합니다." }, { status: 400 });
      }

      const updatedItems = items.map((i) => {
        if (i.id !== itemId) return i;
        return {
          ...i,
          unit_id: destUnitId,
          major_unit_id: targetMajorUnitId || i.major_unit_id,
          minor_unit_id: targetMinorUnitId || destUnitId,
        };
      });

      await saveTextbookItems(updatedItems);
      return NextResponse.json({ success: true, items: updatedItems });
    }

    return NextResponse.json({ success: false, error: "지원하지 않는 action입니다." }, { status: 400 });
  } catch (error: any) {
    console.error("Textbook POST error:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

// PUT: 원천 라이브러리에서 선택된 문항들을 특정 단원(depth 1~N 모두)에 일괄 담기
export async function PUT(req: NextRequest) {
  try {
    const auth = await requireMenuPermission("textbookdatamgr", "write");
    if (!auth.ok) return auth.response;

    const body = await req.json();
    const { textbookId, unitId, majorUnitId, minorUnitId, items: rawItems } = body;
    const resolvedUnitId = unitId || minorUnitId || majorUnitId;

    if (!textbookId || !resolvedUnitId || !Array.isArray(rawItems) || rawItems.length === 0) {
      return NextResponse.json(
        { success: false, error: "textbookId, unitId 및 1개 이상의 items가 필요합니다." },
        { status: 400 }
      );
    }

    const textbooks = await getTextbooks();
    const tb = textbooks.find((t) => t.id === textbookId);
    if (!tb) {
      return NextResponse.json({ success: false, error: "교재를 찾을 수 없습니다." }, { status: 404 });
    }

    const unitPath = findUnitPath(normalizeTextbookUnits(tb), resolvedUnitId);
    const resolvedMajorId = majorUnitId || unitPath[0]?.id || resolvedUnitId;
    const resolvedMinorId = minorUnitId || unitPath[1]?.id || resolvedUnitId;
    const unitCode = unitPath.length > 0 ? unitPath[unitPath.length - 1].code : null;

    const currentItems = await getTextbookItems();

    const unitItems = currentItems.filter(
      (i) => i.textbook_id === textbookId && getItemResolvedUnitId(i) === resolvedUnitId
    );
    let maxOrder = unitItems.reduce((max, i) => Math.max(max, i.order_index || 0), 0);

    const createdItems: TextbookItem[] = rawItems.map((raw: any) => {
      maxOrder += 1;
      return {
        id: `tbi_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        textbook_id: textbookId,
        unit_id: resolvedUnitId,
        unit_code: unitCode,
        major_unit_id: resolvedMajorId,
        minor_unit_id: resolvedMinorId,
        grade: tb.grade || "중2",
        drive_id: raw.drive_id,
        name: raw.name,
        display_name: raw.display_name || null,
        folder_name: raw.folder_name || null,
        folder_path: raw.folder_path || null,
        folder_id: raw.folder_id || null,
        question_number: raw.question_number ?? null,
        question_image_drive_id: raw.question_image_drive_id || null,
        order_index: maxOrder,
        added_at: new Date().toISOString(),
      };
    });

    const updatedItems = [...currentItems, ...createdItems];
    await saveTextbookItems(updatedItems);

    return NextResponse.json({
      success: true,
      addedCount: createdItems.length,
      items: updatedItems,
      addedItems: createdItems,
    });
  } catch (error: any) {
    console.error("Textbook PUT error:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
