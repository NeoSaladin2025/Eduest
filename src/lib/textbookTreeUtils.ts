import { ExamLibraryNode } from './examLibraryTree';
import { MajorUnit, MinorUnit, Textbook, TextbookItem, TextbookUnit } from './textbookTypes';

export interface AutoFilePayload {
  drive_id: string;
  name: string;
  grade?: string;
  question_image_drive_id?: string | null;
  folder_id?: string;
  folder_name?: string;
  folder_path?: string;
  question_number?: number | null;
  display_name?: string;
}

export interface AutoDraftUnit {
  tempId: string;
  name: string;
  depth: number;
  code: string;
  sourceFolderId: string;
  items: AutoFilePayload[];
  children: AutoDraftUnit[];
}

export type DeepFolderPolicy = 'cap3' | 'preserve';

export interface AutoStructureAnalysis {
  suggestedBookName: string;
  rootFolderId: string | null;
  rootFolderName: string | null;
  detectedMaxDepth: number;
  hasDeepSubfolders: boolean; // detectedMaxDepth >= 4
  appliedPolicy: DeepFolderPolicy;
  totalUnitCount: number;
  totalItemCount: number;
  depthCounts: Record<number, number>;
  units: AutoDraftUnit[];
}

export function parseQuestionNum(fileName: string): number | null {
  const match = fileName.match(/(\d+)(?:\.[^.]+)?$/);
  if (match) {
    const num = parseInt(match[1], 10);
    return isNaN(num) ? null : num;
  }
  return null;
}

export function compareNamesNatural(a: string, b: string): number {
  return a.localeCompare(b, 'ko', { numeric: true, sensitivity: 'base' });
}

export function sortLibraryFiles(files: ExamLibraryNode[]): ExamLibraryNode[] {
  return [...files].sort((a, b) => {
    const numA = parseQuestionNum(a.name);
    const numB = parseQuestionNum(b.name);
    if (numA !== null && numB !== null && numA !== numB) {
      return numA - numB;
    }
    return compareNamesNatural(a.name, b.name);
  });
}

export function sortLibraryFolders(folders: ExamLibraryNode[]): ExamLibraryNode[] {
  return [...folders].sort((a, b) => compareNamesNatural(a.name, b.name));
}

export function getUnitDepthLabel(depth: number): string {
  if (depth <= 1) return '대단원';
  if (depth === 2) return '중단원';
  if (depth === 3) return '소단원';
  return `${depth}단원`;
}

export function getUnitShortDepthLabel(depth: number): string {
  if (depth <= 1) return '대';
  if (depth === 2) return '중';
  if (depth === 3) return '소';
  return '세부';
}

/**
 * 재귀 단원 트리의 depth / code / order_index 를 일관되게 재계산
 */
export function recomputeUnitCodes(
  units: TextbookUnit[],
  parentId: string | null = null,
  parentCode: string = '',
  depth: number = 1
): TextbookUnit[] {
  return units.map((u, idx) => {
    const order = idx + 1;
    const code = parentCode ? `${parentCode}.${order}` : `${order}`;
    return {
      ...u,
      parent_id: parentId,
      depth,
      code,
      order_index: order,
      children: recomputeUnitCodes(u.children || [], u.id, code, depth + 1),
    };
  });
}

/**
 * 기존 2단 major_units 를 N단계 TextbookUnit[] 로 정규화
 */
export function normalizeTextbookUnits(tb: Textbook): TextbookUnit[] {
  if (Array.isArray(tb.units) && tb.units.length > 0) {
    return recomputeUnitCodes(tb.units);
  }
  const majors = Array.isArray(tb.major_units) ? tb.major_units : [];
  const converted: TextbookUnit[] = majors.map((maj, majIdx) => {
    const majCode = `${majIdx + 1}`;
    const children: TextbookUnit[] = (maj.minor_units || []).map((min, minIdx) => ({
      id: min.id,
      textbook_id: tb.id,
      parent_id: maj.id,
      name: min.name,
      depth: 2,
      code: `${majCode}.${minIdx + 1}`,
      order_index: minIdx + 1,
      children: [],
    }));
    return {
      id: maj.id,
      textbook_id: tb.id,
      parent_id: null,
      name: maj.name,
      depth: 1,
      code: majCode,
      order_index: majIdx + 1,
      children,
    };
  });
  return converted;
}

/**
 * 하위 호환성을 위해 TextbookUnit[] 에서 major_units(최대 2단계) 파생 생성
 */
export function toLegacyMajorUnits(textbookId: string, units: TextbookUnit[]): MajorUnit[] {
  return units.map((u, majIdx) => {
    const minors: MinorUnit[] = (u.children || []).map((child, minIdx) => ({
      id: child.id,
      major_unit_id: u.id,
      name: child.name,
      order_index: minIdx + 1,
    }));
    return {
      id: u.id,
      textbook_id: textbookId,
      name: u.name,
      order_index: majIdx + 1,
      minor_units: minors,
    };
  });
}

export function getMaxDepthOfUnits(units: TextbookUnit[]): number {
  let max = 0;
  function walk(list: TextbookUnit[]) {
    for (const u of list) {
      if (u.depth > max) max = u.depth;
      if (u.children?.length) walk(u.children);
    }
  }
  walk(units);
  return max;
}

export function countAllUnits(units: TextbookUnit[]): number {
  let count = 0;
  function walk(list: TextbookUnit[]) {
    for (const u of list) {
      count += 1;
      if (u.children?.length) walk(u.children);
    }
  }
  walk(units);
  return count;
}

export function findUnitById(units: TextbookUnit[], unitId: string): TextbookUnit | null {
  for (const u of units) {
    if (u.id === unitId) return u;
    if (u.children?.length) {
      const found = findUnitById(u.children, unitId);
      if (found) return found;
    }
  }
  return null;
}

export function findUnitPath(units: TextbookUnit[], unitId: string): TextbookUnit[] {
  for (const u of units) {
    if (u.id === unitId) return [u];
    if (u.children?.length) {
      const childPath = findUnitPath(u.children, unitId);
      if (childPath.length > 0) return [u, ...childPath];
    }
  }
  return [];
}

export function collectDescendantUnitIds(unit: TextbookUnit): string[] {
  const ids = [unit.id];
  for (const child of unit.children || []) {
    ids.push(...collectDescendantUnitIds(child));
  }
  return ids;
}

/**
 * TextbookItem 이 특정 unitId 에 직접 속하는지 판별 (레거시 데이터 호환)
 */
export function getItemResolvedUnitId(item: TextbookItem): string {
  return item.unit_id || item.minor_unit_id || item.major_unit_id;
}

export function addChildUnitInTree(
  units: TextbookUnit[],
  parentId: string | null,
  newUnit: TextbookUnit
): TextbookUnit[] {
  if (!parentId) {
    return recomputeUnitCodes([...units, newUnit]);
  }
  const inserted = units.map((u) => {
    if (u.id === parentId) {
      return { ...u, children: [...(u.children || []), newUnit] };
    }
    if (u.children?.length) {
      return { ...u, children: addChildUnitInTree(u.children, parentId, newUnit) };
    }
    return u;
  });
  return recomputeUnitCodes(inserted);
}

export function renameUnitInTree(
  units: TextbookUnit[],
  unitId: string,
  newName: string
): TextbookUnit[] {
  return units.map((u) => {
    if (u.id === unitId) {
      return { ...u, name: newName };
    }
    if (u.children?.length) {
      return { ...u, children: renameUnitInTree(u.children, unitId, newName) };
    }
    return u;
  });
}

export function deleteUnitInTree(units: TextbookUnit[], unitId: string): TextbookUnit[] {
  const filtered = units
    .filter((u) => u.id !== unitId)
    .map((u) => ({
      ...u,
      children: deleteUnitInTree(u.children || [], unitId),
    }));
  return recomputeUnitCodes(filtered);
}

export function moveUnitInTree(
  units: TextbookUnit[],
  unitId: string,
  direction: 'up' | 'down'
): TextbookUnit[] {
  const idx = units.findIndex((u) => u.id === unitId);
  if (idx !== -1) {
    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= units.length) return units;
    const next = [...units];
    const tmp = next[idx];
    next[idx] = next[targetIdx];
    next[targetIdx] = tmp;
    return recomputeUnitCodes(next);
  }
  return recomputeUnitCodes(
    units.map((u) => ({
      ...u,
      children: u.children?.length ? moveUnitInTree(u.children, unitId, direction) : [],
    }))
  );
}

/**
 * 원천 폴더 트리에서 체크된 폴더·파일을 분석해 자동 교재 DB 초안을 생성
 */
export function analyzeAutoFolderSelection(params: {
  rawTree: ExamLibraryNode[];
  selectedFolderIds: Set<string>;
  excludedFileIds: Set<string>;
  selectedGrade: string;
  policy: DeepFolderPolicy;
  numberRanges?: { start: number; end: number }[];
}): AutoStructureAnalysis | null {
  const { rawTree, selectedFolderIds, excludedFileIds, selectedGrade, policy, numberRanges } = params;
  if (selectedFolderIds.size === 0) return null;

  // 각 폴더의 부모 이름 추적 맵 구축
  const parentNameMap = new Map<string, string>();
  function indexParents(nodes: ExamLibraryNode[], parentName: string | null) {
    for (const n of nodes) {
      if (n.type === 'folder') {
        if (parentName) parentNameMap.set(n.drive_id, parentName);
        if (n.subFolders?.length) indexParents(n.subFolders, n.name);
      }
    }
  }
  indexParents(rawTree, null);

  // 선택된 최상위 폴더들(부모가 선택되지 않은 체크 폴더) 찾기
  const selectedRoots: ExamLibraryNode[] = [];
  function findSelectedRoots(nodes: ExamLibraryNode[], ancestorSelected: boolean) {
    for (const n of sortLibraryFolders(nodes.filter((x) => x.type === 'folder'))) {
      const isChecked = selectedFolderIds.has(n.drive_id);
      if (isChecked && !ancestorSelected) {
        selectedRoots.push(n);
      } else if (n.subFolders?.length) {
        findSelectedRoots(n.subFolders, ancestorSelected || isChecked);
      }
    }
  }
  findSelectedRoots(rawTree, false);

  if (selectedRoots.length === 0) return null;

  // 단일 루트 폴더에 하위 폴더가 존재하면 그 루트 폴더가 "교재" 역할을 하고 자식이 대단원(depth 1)이 됨.
  // 여러 형제 폴더를 직접 체크했거나 단일 폴더에 하위 폴더가 아예 없으면 체크된 폴더 자체가 대단원(depth 1)이 됨.
  let unitRootFolders: ExamLibraryNode[] = [];
  let suggestedBookName = '';
  let rootFolderId: string | null = null;
  let rootFolderName: string | null = null;

  if (selectedRoots.length === 1) {
    const root = selectedRoots[0];
    rootFolderId = root.drive_id;
    rootFolderName = root.name;
    const parentName = parentNameMap.get(root.drive_id);
    suggestedBookName = parentName && parentName !== '교재' ? `[${parentName}] ${root.name}` : root.name;

    const checkedSubFolders = sortLibraryFolders(
      (root.subFolders || []).filter((sf) => hasAnySelectedInSubtree(sf, selectedFolderIds))
    );

    if (checkedSubFolders.length > 0) {
      unitRootFolders = checkedSubFolders;
      // 루트 직속 파일도 함께 있는 경우 첫 대단원으로 흡수하거나 별도 단원 추가
    } else {
      unitRootFolders = [root];
    }
  } else {
    // 다중 루트 선택: 공통 부모 폴더명을 교재명 후보로 사용
    const firstParent = parentNameMap.get(selectedRoots[0].drive_id);
    const sameParent = selectedRoots.every((r) => parentNameMap.get(r.drive_id) === firstParent);
    suggestedBookName = sameParent && firstParent ? `[${selectedGrade}] ${firstParent}` : `[${selectedGrade}] 통합 교재`;
    rootFolderId = selectedRoots[0].drive_id;
    rootFolderName = sameParent && firstParent ? firstParent : selectedRoots[0].name;
    unitRootFolders = selectedRoots;
  }

  function hasAnySelectedInSubtree(folder: ExamLibraryNode, checkedSet: Set<string>): boolean {
    if (checkedSet.has(folder.drive_id)) return true;
    return (folder.subFolders || []).some((sf) => hasAnySelectedInSubtree(sf, checkedSet));
  }

  function filterFile(fileNode: ExamLibraryNode): boolean {
    if (excludedFileIds.has(fileNode.drive_id)) return false;
    if (numberRanges && numberRanges.length > 0) {
      const qNum = parseQuestionNum(fileNode.name);
      if (qNum !== null && !numberRanges.some((r) => qNum >= r.start && qNum <= r.end)) {
        return false;
      }
    }
    return true;
  }

  function mapFiles(folder: ExamLibraryNode, folderPath: string): AutoFilePayload[] {
    return sortLibraryFiles(folder.files || [])
      .filter(filterFile)
      .map((f) => ({
        drive_id: f.drive_id,
        name: f.name,
        grade: f.grade || selectedGrade,
        question_image_drive_id: f.question_image_drive_id || null,
        folder_id: folder.drive_id,
        folder_name: folder.name,
        folder_path: folderPath,
        question_number: parseQuestionNum(f.name),
      }));
  }

  // 먼저 최대 폴더 깊이(선택된 폴더만 기준) 계산
  function measureMaxDepth(folder: ExamLibraryNode, currentDepth: number): number {
    let maxD = selectedFolderIds.has(folder.drive_id) ? currentDepth : 0;
    for (const sub of folder.subFolders || []) {
      if (hasAnySelectedInSubtree(sub, selectedFolderIds)) {
        const childD = measureMaxDepth(sub, currentDepth + 1);
        if (childD > maxD) maxD = childD;
      }
    }
    return maxD;
  }

  let detectedMaxDepth = 0;
  for (const rf of unitRootFolders) {
    const d = measureMaxDepth(rf, 1);
    if (d > detectedMaxDepth) detectedMaxDepth = d;
  }
  if (detectedMaxDepth === 0) detectedMaxDepth = 1;

  // 재귀적으로 선택된 하위 폴더 안의 모든 파일 수집 (cap3 모드에서 depth >= 3일 때 사용)
  function collectSubtreeFiles(folder: ExamLibraryNode, pathPrefix: string): AutoFilePayload[] {
    const collected: AutoFilePayload[] = [];
    if (selectedFolderIds.has(folder.drive_id)) {
      collected.push(...mapFiles(folder, pathPrefix));
    }
    for (const sub of sortLibraryFolders(folder.subFolders || [])) {
      if (hasAnySelectedInSubtree(sub, selectedFolderIds)) {
        collected.push(...collectSubtreeFiles(sub, `${pathPrefix} > ${sub.name}`));
      }
    }
    return collected;
  }

  // 선택된 폴더에서 실제 Draft Unit 트리 생성
  function buildDraftNode(
    folder: ExamLibraryNode,
    depth: number,
    codePrefix: string,
    idx: number,
    pathPrefix: string
  ): AutoDraftUnit | null {
    if (!hasAnySelectedInSubtree(folder, selectedFolderIds)) return null;

    const code = codePrefix ? `${codePrefix}.${idx}` : `${idx}`;
    const currentPath = pathPrefix ? `${pathPrefix} > ${folder.name}` : folder.name;

    // 4겹 이상이고 cap3(3중 구조 압축) 선택 시, depth === 3 에서 하위 모든 폴더 문항을 통합 수집
    if (policy === 'cap3' && depth >= 3) {
      const mergedItems = collectSubtreeFiles(folder, currentPath);
      return {
        tempId: `draft_${folder.drive_id}`,
        name: folder.name,
        depth: 3,
        code,
        sourceFolderId: folder.drive_id,
        items: mergedItems,
        children: [],
      };
    }

    const directItems = selectedFolderIds.has(folder.drive_id) ? mapFiles(folder, currentPath) : [];
    const childFolders = sortLibraryFolders(
      (folder.subFolders || []).filter((sf) => hasAnySelectedInSubtree(sf, selectedFolderIds))
    );

    const children: AutoDraftUnit[] = [];
    let childIdx = 1;
    for (const sub of childFolders) {
      const built = buildDraftNode(sub, depth + 1, code, childIdx, currentPath);
      if (built) {
        children.push(built);
        childIdx += 1;
      }
    }

    // 중간 노드가 체크되지 않았는데 자식이 1개 이상 선택되어 통과한 경우에도 계층 유지
    return {
      tempId: `draft_${folder.drive_id}`,
      name: folder.name,
      depth,
      code,
      sourceFolderId: folder.drive_id,
      items: directItems,
      children,
    };
  }

  const units: AutoDraftUnit[] = [];
  let topIdx = 1;

  // 단일 루트 폴더(예: rpm) 직속 파일이 있으면서 하위 대단원 폴더도 있는 경우: "00. 기본 문항"으로 보존
  if (selectedRoots.length === 1 && unitRootFolders[0] !== selectedRoots[0]) {
    const rootDirectFiles = mapFiles(selectedRoots[0], selectedRoots[0].name);
    if (rootDirectFiles.length > 0) {
      units.push({
        tempId: `draft_${selectedRoots[0].drive_id}_direct`,
        name: '00. 공통 문항',
        depth: 1,
        code: `${topIdx}`,
        sourceFolderId: selectedRoots[0].drive_id,
        items: rootDirectFiles,
        children: [],
      });
      topIdx += 1;
    }
  }

  for (const rf of unitRootFolders) {
    const rootPrefix = selectedRoots.length === 1 && unitRootFolders[0] !== selectedRoots[0]
      ? selectedRoots[0].name
      : parentNameMap.get(rf.drive_id) || '';
    const draft = buildDraftNode(rf, 1, '', topIdx, rootPrefix);
    if (draft) {
      units.push(draft);
      topIdx += 1;
    }
  }

  // 통계 집계
  const depthCounts: Record<number, number> = {};
  let totalUnitCount = 0;
  let totalItemCount = 0;

  function tally(list: AutoDraftUnit[]) {
    for (const u of list) {
      totalUnitCount += 1;
      depthCounts[u.depth] = (depthCounts[u.depth] || 0) + 1;
      totalItemCount += u.items.length;
      if (u.children.length > 0) tally(u.children);
    }
  }
  tally(units);

  return {
    suggestedBookName,
    rootFolderId,
    rootFolderName,
    detectedMaxDepth,
    hasDeepSubfolders: detectedMaxDepth >= 4,
    appliedPolicy: policy,
    totalUnitCount,
    totalItemCount,
    depthCounts,
    units,
  };
}
