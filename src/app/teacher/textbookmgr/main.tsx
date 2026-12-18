'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  BookOpen,
  Layers,
  FolderTree,
  Folder,
  FolderOpen,
  ChevronRight,
  ChevronDown,
  Plus,
  Trash2,
  Edit3,
  CheckSquare,
  Square,
  MinusSquare,
  ArrowRight,
  ArrowUp,
  ArrowDown,
  Sparkles,
  Loader2,
  Eye,
  Search,
  Filter,
  BookMarked,
  ListPlus,
  Wand2,
  Wrench,
  CheckCircle2,
  GitBranch,
  AlertTriangle,
} from 'lucide-react';
import { ExamLibraryNode } from '@/lib/examLibraryTree';
import { Textbook, TextbookItem, TextbookUnit } from '@/lib/textbookTypes';
import {
  AutoDraftUnit,
  DeepFolderPolicy,
  analyzeAutoFolderSelection,
  compareNamesNatural,
  findUnitPath,
  getItemResolvedUnitId,
  getUnitShortDepthLabel,
  normalizeTextbookUnits,
  parseQuestionNum,
  sortLibraryFiles,
  sortLibraryFolders,
} from '@/lib/textbookTreeUtils';
import {
  AutoDraftDiffReport,
  computeAutoDraftDiffReport,
  findMatchingTextbooksForAutoSelection,
} from '@/lib/textbookDiffUtils';
import { setCachedTextbooks } from '@/lib/teacherAnalyticsCache';

const GRADES = ['중1', '중2', '중3', '고1', '고2', '고3'];

export interface NumberRange {
  id: string;
  start: string;
  end: string;
}

export interface RawFileSelection {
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

function getDepthBadgeStyle(depth: number): string {
  if (depth <= 1) return 'bg-slate-200 text-slate-700';
  if (depth === 2) return 'bg-indigo-100 text-indigo-700';
  if (depth === 3) return 'bg-purple-100 text-purple-700';
  return 'bg-emerald-100 text-emerald-700';
}

export default function TextbookDataManagerMain() {
  // 1. 학년 및 트랙 모드 상태 (수동 vs 자동 투트랙)
  const [selectedGrade, setSelectedGrade] = useState<string>('고1');
  const [builderTrack, setBuilderTrack] = useState<'manual' | 'auto'>('auto');

  // 2. 원천 라이브러리 상태
  const [rawTree, setRawTree] = useState<ExamLibraryNode[]>([]);
  const [loadingRaw, setLoadingRaw] = useState<boolean>(true);
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set());
  const [searchKeyword, setSearchKeyword] = useState<string>('');

  // 3-A. 수동 모드 상태 (구간 추출기 & 개별 파일 체크)
  const [selectedFolderIds, setSelectedFolderIds] = useState<Set<string>>(new Set());
  const [numberRanges, setNumberRanges] = useState<NumberRange[]>([
    { id: 'default', start: '1', end: '15' },
  ]);
  const [selectedRawFiles, setSelectedRawFiles] = useState<RawFileSelection[]>([]);

  // 3-B. 자동 모드 상태 (연쇄 폴더 체크 + 개별 파일 제외 + 깊이 분석 정책)
  const [autoSelectedFolderIds, setAutoSelectedFolderIds] = useState<Set<string>>(new Set());
  const [autoExcludedFileIds, setAutoExcludedFileIds] = useState<Set<string>>(new Set());
  const [autoDeepPolicy, setAutoDeepPolicy] = useState<DeepFolderPolicy>('cap3');
  const [autoBookName, setAutoBookName] = useState<string>('');
  const [isAutoBookNameEdited, setIsAutoBookNameEdited] = useState<boolean>(false);
  const [autoUseRangeFilter, setAutoUseRangeFilter] = useState<boolean>(false);
  const [rightAutoView, setRightAutoView] = useState<'preview' | 'saved'>('preview');
  const [upsertTargetBookId, setUpsertTargetBookId] = useState<string | null>(null);
  const [cascadeFullPublished, setCascadeFullPublished] = useState<boolean>(true);

  // 4. 교재 DB 상태
  const [textbooks, setTextbooks] = useState<Textbook[]>([]);
  const [allItems, setAllItems] = useState<TextbookItem[]>([]);
  const [loadingTextbooks, setLoadingTextbooks] = useState<boolean>(true);
  const [selectedTextbookId, setSelectedTextbookId] = useState<string | null>(null);

  // 5. 현재 매핑 타깃 단원 상태 (depth 1~4+ 범용)
  const [activeTargetUnitId, setActiveTargetUnitId] = useState<string | null>(null);

  // 6. 단원/문항 펼침/접기 상태
  const [collapsedUnits, setCollapsedUnits] = useState<Set<string>>(new Set());
  const [expandedItemLists, setExpandedItemLists] = useState<Set<string>>(new Set());

  // 7. 진행 상태 플래그
  const [isExtracting, setIsExtracting] = useState<boolean>(false);
  const [actionLoading, setActionLoading] = useState<boolean>(false);

  // 8. 모달 상태
  const [isBookModalOpen, setIsBookModalOpen] = useState<boolean>(false);
  const [bookModalMode, setBookModalMode] = useState<'create' | 'edit'>('create');
  const [bookModalName, setBookModalName] = useState<string>('');
  const [bookModalGrade, setBookModalGrade] = useState<string>('고1');
  const [bookModalDesc, setBookModalDesc] = useState<string>('');

  const [isUnitModalOpen, setIsUnitModalOpen] = useState<boolean>(false);
  const [unitModalMode, setUnitModalMode] = useState<'create' | 'edit'>('create');
  const [unitModalName, setUnitModalName] = useState<string>('');
  const [unitModalParentId, setUnitModalParentId] = useState<string | null>(null);
  const [unitModalTargetId, setUnitModalTargetId] = useState<string | null>(null);
  const [unitModalDepthLabel, setUnitModalDepthLabel] = useState<string>('단원');

  const [isBatchOutlineOpen, setIsBatchOutlineOpen] = useState<boolean>(false);
  const [batchOutlineText, setBatchOutlineText] = useState<string>('');

  // 9. 미리보기 상태
  const [previewFileId, setPreviewFileId] = useState<string | null>(null);
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState<boolean>(false);

  // ── 데이터 로드 ──
  const fetchRawLibrary = async (grade: string) => {
    setLoadingRaw(true);
    try {
      const res = await fetch(`/api/test2/raw-library?grade=${encodeURIComponent(grade)}`);
      const data = await res.json();
      if (data.success && Array.isArray(data.tree)) {
        setRawTree(data.tree);
        const initialExpanded = new Set<string>();
        data.tree.slice(0, 5).forEach((n: ExamLibraryNode) => initialExpanded.add(n.drive_id));
        setExpandedFolders(initialExpanded);
      } else {
        setRawTree([]);
      }
    } catch (e) {
      console.error('원천 라이브러리 로드 실패:', e);
      setRawTree([]);
    } finally {
      setLoadingRaw(false);
    }
  };

  const fetchTextbookData = async (grade: string, preferredBookId?: string) => {
    setLoadingTextbooks(true);
    try {
      const res = await fetch(`/api/textbook/bank?grade=${encodeURIComponent(grade)}`);
      const data = await res.json();
      if (data.success && Array.isArray(data.textbooks)) {
        setTextbooks(data.textbooks);
        setAllItems(data.items || []);

        if (data.textbooks.length > 0) {
          const targetId = preferredBookId || selectedTextbookId;
          const matched = data.textbooks.find((t: Textbook) => t.id === targetId);
          const currentBook: Textbook = matched || data.textbooks[0];
          setSelectedTextbookId(currentBook.id);

          const units = normalizeTextbookUnits(currentBook);
          if (units.length > 0) {
            const firstUnit = units[0];
            const firstLeaf = firstUnit.children?.length > 0 ? firstUnit.children[0] : firstUnit;
            setActiveTargetUnitId(firstLeaf.id);
          } else {
            setActiveTargetUnitId(null);
          }
        } else {
          setSelectedTextbookId(null);
          setActiveTargetUnitId(null);
        }
      }
    } catch (e) {
      console.error('교재 데이터 로드 실패:', e);
    } finally {
      setLoadingTextbooks(false);
    }
  };

  useEffect(() => {
    fetchRawLibrary(selectedGrade);
    fetchTextbookData(selectedGrade);
    setSelectedFolderIds(new Set());
    setSelectedRawFiles([]);
    setAutoSelectedFolderIds(new Set());
    setAutoExcludedFileIds(new Set());
    setAutoBookName('');
    setIsAutoBookNameEdited(false);
  }, [selectedGrade]);

  // 현재 활성 교재 & 정규화된 N단계 단원 트리
  const currentTextbook = useMemo(() => {
    return textbooks.find((t) => t.id === selectedTextbookId) || null;
  }, [textbooks, selectedTextbookId]);

  const currentUnits = useMemo<TextbookUnit[]>(() => {
    if (!currentTextbook) return [];
    return normalizeTextbookUnits(currentTextbook);
  }, [currentTextbook]);

  const currentTextbookItems = useMemo(() => {
    if (!selectedTextbookId) return [];
    return allItems.filter((i) => i.textbook_id === selectedTextbookId);
  }, [allItems, selectedTextbookId]);

  const activeTargetPath = useMemo(() => {
    if (!activeTargetUnitId || currentUnits.length === 0) return [];
    return findUnitPath(currentUnits, activeTargetUnitId);
  }, [currentUnits, activeTargetUnitId]);

  // 원천 트리 폴더 맵 & 재귀 유틸
  const rawFolderMap = useMemo(() => {
    const map = new Map<string, ExamLibraryNode>();
    function traverse(nodes: ExamLibraryNode[]) {
      nodes.forEach((n) => {
        if (n.type === 'folder') {
          map.set(n.drive_id, n);
          if (n.subFolders) traverse(n.subFolders);
        }
      });
    }
    traverse(rawTree);
    return map;
  }, [rawTree]);

  function getDescendantFolderIds(folderNode: ExamLibraryNode): string[] {
    const ids = [folderNode.drive_id];
    (folderNode.subFolders || []).forEach((sub) => {
      ids.push(...getDescendantFolderIds(sub));
    });
    return ids;
  }

  function getDescendantFileIds(folderNode: ExamLibraryNode): string[] {
    const ids = (folderNode.files || []).map((f) => f.drive_id);
    (folderNode.subFolders || []).forEach((sub) => {
      ids.push(...getDescendantFileIds(sub));
    });
    return ids;
  }

  function countRecursiveFiles(folderNode: ExamLibraryNode): number {
    let count = folderNode.files?.length || 0;
    (folderNode.subFolders || []).forEach((sub) => {
      count += countRecursiveFiles(sub);
    });
    return count;
  }

  function getAllFilesInFolder(folderNode: ExamLibraryNode, currentPath: string = ''): RawFileSelection[] {
    const list: RawFileSelection[] = [];
    const thisPath = currentPath ? `${currentPath} > ${folderNode.name}` : folderNode.name;

    if (folderNode.files) {
      sortLibraryFiles(folderNode.files).forEach((f) => {
        list.push({
          drive_id: f.drive_id,
          name: f.name,
          grade: f.grade || selectedGrade,
          question_image_drive_id: f.question_image_drive_id,
          folder_id: folderNode.drive_id,
          folder_name: folderNode.name,
          folder_path: thisPath,
          question_number: parseQuestionNum(f.name),
        });
      });
    }

    if (folderNode.subFolders) {
      sortLibraryFolders(folderNode.subFolders).forEach((sub) => {
        list.push(...getAllFilesInFolder(sub, thisPath));
      });
    }
    return list;
  }

  // 파싱된 번호 구간
  const parsedNumberRanges = useMemo(() => {
    return numberRanges
      .map((r) => ({
        start: parseInt(r.start, 10),
        end: parseInt(r.end, 10),
      }))
      .filter((r) => !isNaN(r.start) && !isNaN(r.end) && r.start <= r.end);
  }, [numberRanges]);

  // ── 수동 모드: 구간 일괄 추출 매칭 문항 ──
  const matchedItemsFromRanges = useMemo(() => {
    if (selectedFolderIds.size === 0) return [];

    const candidateFiles: RawFileSelection[] = [];
    selectedFolderIds.forEach((fId) => {
      const folder = rawFolderMap.get(fId);
      if (folder) {
        candidateFiles.push(...getAllFilesInFolder(folder, folder.name));
      }
    });

    if (parsedNumberRanges.length === 0) return candidateFiles;

    return candidateFiles.filter((file) => {
      const num = file.question_number;
      if (num === null || num === undefined) return true;
      return parsedNumberRanges.some((rng) => num >= rng.start && num <= rng.end);
    });
  }, [selectedFolderIds, parsedNumberRanges, rawFolderMap]);

  // ── 자동 모드: 원천 폴더 구조 실시간 분석 ──
  const autoAnalysis = useMemo(() => {
    if (builderTrack !== 'auto' || autoSelectedFolderIds.size === 0) return null;
    return analyzeAutoFolderSelection({
      rawTree,
      selectedFolderIds: autoSelectedFolderIds,
      excludedFileIds: autoExcludedFileIds,
      selectedGrade,
      policy: autoDeepPolicy,
      numberRanges: autoUseRangeFilter ? parsedNumberRanges : undefined,
    });
  }, [
    builderTrack,
    rawTree,
    autoSelectedFolderIds,
    autoExcludedFileIds,
    selectedGrade,
    autoDeepPolicy,
    autoUseRangeFilter,
    parsedNumberRanges,
  ]);

  useEffect(() => {
    if (autoAnalysis && !isAutoBookNameEdited) {
      setAutoBookName(autoAnalysis.suggestedBookName);
    }
    if (!autoAnalysis && !isAutoBookNameEdited) {
      setAutoBookName('');
    }
  }, [autoAnalysis, isAutoBookNameEdited]);

  // 자동 선택 시 오른쪽 미리보기 자동 표시
  useEffect(() => {
    if (builderTrack === 'auto' && autoSelectedFolderIds.size > 0) {
      setRightAutoView('preview');
    }
  }, [builderTrack, autoSelectedFolderIds.size]);

  // 원천 폴더 선택과 일치하는 기존 교재 DB 자동 매칭 + Diff 분석
  const matchedExistingBooks = useMemo(() => {
    if (!autoAnalysis) return [];
    return findMatchingTextbooksForAutoSelection(textbooks, autoAnalysis, selectedGrade);
  }, [autoAnalysis, textbooks, selectedGrade]);

  const resolvedUpsertTargetBook = useMemo(() => {
    if (!autoAnalysis || upsertTargetBookId === '__NEW__') return null;
    if (upsertTargetBookId) {
      const explicit = textbooks.find((tb) => tb.id === upsertTargetBookId);
      if (explicit) return explicit;
    }
    return matchedExistingBooks[0] || null;
  }, [autoAnalysis, upsertTargetBookId, textbooks, matchedExistingBooks]);

  const autoDiffReport = useMemo<AutoDraftDiffReport | null>(() => {
    if (!autoAnalysis || !resolvedUpsertTargetBook) return null;
    const targetItems = allItems.filter((i) => i.textbook_id === resolvedUpsertTargetBook.id);
    return computeAutoDraftDiffReport(autoAnalysis, resolvedUpsertTargetBook, targetItems);
  }, [autoAnalysis, resolvedUpsertTargetBook, allItems]);

  // 폴더 선택이 비워지면 업서트 타깃 선택 초기화
  useEffect(() => {
    if (autoSelectedFolderIds.size === 0) {
      setUpsertTargetBookId(null);
    }
  }, [autoSelectedFolderIds.size]);

  // ── 구간 추가/수정 ──
  const addNumberRange = () => {
    setNumberRanges((prev) => [...prev, { id: `range_${Date.now()}`, start: '', end: '' }]);
  };

  const updateNumberRange = (id: string, field: 'start' | 'end', value: string) => {
    setNumberRanges((prev) => prev.map((r) => (r.id === id ? { ...r, [field]: value } : r)));
  };

  const removeNumberRange = (id: string) => {
    setNumberRanges((prev) => prev.filter((r) => r.id !== id));
  };

  // ── 수동 모드 폴더 체크 ──
  const toggleManualFolderSelection = (folderId: string) => {
    setSelectedFolderIds((prev) => {
      const next = new Set(prev);
      if (next.has(folderId)) next.delete(folderId);
      else next.add(folderId);
      return next;
    });
  };

  // ── 자동 모드 폴더 연쇄 체크 (1클릭 전체 선택 + 개별 해제) ──
  const getAutoFolderCheckState = (folderNode: ExamLibraryNode): 'checked' | 'partial' | 'unchecked' => {
    const descFolderIds = getDescendantFolderIds(folderNode);
    const checkedFolderCount = descFolderIds.filter((id) => autoSelectedFolderIds.has(id)).length;
    if (checkedFolderCount === 0) return 'unchecked';
    if (checkedFolderCount < descFolderIds.length) return 'partial';

    const descFileIds = getDescendantFileIds(folderNode);
    const hasExcludedFile = descFileIds.some((id) => autoExcludedFileIds.has(id));
    return hasExcludedFile ? 'partial' : 'checked';
  };

  const toggleAutoFolderCascade = (folderNode: ExamLibraryNode) => {
    const state = getAutoFolderCheckState(folderNode);
    const descFolderIds = getDescendantFolderIds(folderNode);
    const descFileIds = getDescendantFileIds(folderNode);

    if (state === 'checked') {
      // 전체 해제
      setAutoSelectedFolderIds((prev) => {
        const next = new Set(prev);
        descFolderIds.forEach((id) => next.delete(id));
        return next;
      });
    } else {
      // 미선택 또는 부분선택 -> 하위 폴더/파일 모두 일괄 선택 & 제외 초기화
      setAutoSelectedFolderIds((prev) => {
        const next = new Set(prev);
        descFolderIds.forEach((id) => next.add(id));
        return next;
      });
      setAutoExcludedFileIds((prev) => {
        const next = new Set(prev);
        descFileIds.forEach((id) => next.delete(id));
        return next;
      });
      // 선택된 루트가 펼쳐져 있지 않다면 1단계만 살짝 펼쳐 구조를 바로 보여줌
      setExpandedFolders((prev) => {
        const next = new Set(prev);
        next.add(folderNode.drive_id);
        return next;
      });
    }
  };

  const toggleAutoFileExclude = (fileId: string, parentFolderId: string) => {
    if (!autoSelectedFolderIds.has(parentFolderId)) {
      // 아직 미체크된 폴더 안의 파일 클릭 시: 해당 폴더를 켜고, 형제 파일들을 제외 처리해 해당 파일만 선택
      const folder = rawFolderMap.get(parentFolderId);
      if (!folder) return;
      setAutoSelectedFolderIds((prev) => {
        const next = new Set(prev);
        next.add(parentFolderId);
        return next;
      });
      setAutoExcludedFileIds((prev) => {
        const next = new Set(prev);
        (folder.files || []).forEach((f) => {
          if (f.drive_id !== fileId) next.add(f.drive_id);
          else next.delete(f.drive_id);
        });
        return next;
      });
      return;
    }

    setAutoExcludedFileIds((prev) => {
      const next = new Set(prev);
      if (next.has(fileId)) next.delete(fileId);
      else next.add(fileId);
      return next;
    });
  };

  const handleSelectAllFolders = () => {
    const allIds = new Set<string>();
    rawFolderMap.forEach((_, id) => allIds.add(id));
    if (builderTrack === 'auto') {
      setAutoSelectedFolderIds(allIds);
      setAutoExcludedFileIds(new Set());
    } else {
      setSelectedFolderIds(allIds);
    }
  };

  const handleDeselectAllFolders = () => {
    if (builderTrack === 'auto') {
      setAutoSelectedFolderIds(new Set());
      setAutoExcludedFileIds(new Set());
      setIsAutoBookNameEdited(false);
    } else {
      setSelectedFolderIds(new Set());
    }
  };

  // ── 수동 문항 체크 ──
  const toggleRawFileSelection = (fileNode: ExamLibraryNode, folderNode: ExamLibraryNode, folderPath: string) => {
    setSelectedRawFiles((prev) => {
      const exists = prev.some((f) => f.drive_id === fileNode.drive_id);
      if (exists) {
        return prev.filter((f) => f.drive_id !== fileNode.drive_id);
      }
      return [
        ...prev,
        {
          drive_id: fileNode.drive_id,
          name: fileNode.name,
          grade: fileNode.grade || selectedGrade,
          question_image_drive_id: fileNode.question_image_drive_id,
          folder_id: folderNode.drive_id,
          folder_name: folderNode.name,
          folder_path: folderPath,
          question_number: parseQuestionNum(fileNode.name),
        },
      ];
    });
  };

  // ── 자동 모드: 새 교재 DB 일괄 생성 실행 ──
  const handleAutoCreateTextbook = async () => {
    if (!autoAnalysis || autoAnalysis.units.length === 0) {
      alert('좌측 원천 라이브러리에서 교재로 만들 폴더를 선택해주세요.');
      return;
    }
    const finalName = autoBookName.trim() || autoAnalysis.suggestedBookName;
    if (!finalName) {
      alert('생성할 교재명을 입력해주세요.');
      return;
    }

    setIsExtracting(true);
    try {
      const res = await fetch('/api/textbook/bank', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_textbook_from_tree',
          name: finalName,
          grade: selectedGrade,
          description: `원천 폴더(${autoAnalysis.rootFolderName || ''}) 자동 구축 · 최대 ${autoAnalysis.appliedPolicy === 'cap3' && autoAnalysis.hasDeepSubfolders ? 3 : autoAnalysis.detectedMaxDepth}단계`,
          sourceRootFolderId: autoAnalysis.rootFolderId,
          sourceRootFolderName: autoAnalysis.rootFolderName,
          units: autoAnalysis.units,
        }),
      });
      const data = await res.json();
      if (data.success && data.textbook) {
        alert(
          `✅ '${finalName}' 교재 DB가 자동 생성되었습니다!\n(총 ${data.unitCount}개 단원 · ${data.addedItemCount}문항 수록)`
        );
        await fetchTextbookData(selectedGrade, data.textbook.id);
        setRightAutoView('saved');
        setAutoSelectedFolderIds(new Set());
        setAutoExcludedFileIds(new Set());
        setIsAutoBookNameEdited(false);
      } else {
        alert(data.error || '자동 교재 DB 생성에 실패했습니다.');
      }
    } catch (e) {
      console.error('자동 생성 오류:', e);
      alert('네트워크 오류가 발생했습니다.');
    } finally {
      setIsExtracting(false);
    }
  };

  // ── 자동 모드: 기존 교재 DB 자동 비교 증분 업서트 ──
  const handleAutoUpsertTextbook = async () => {
    if (!autoAnalysis || !autoDiffReport) return;
    if (autoDiffReport.newUnitCount === 0 && autoDiffReport.newItemCount === 0) {
      alert('이미 모든 단원과 문항이 기존 교재 DB에 포함되어 있습니다.');
      return;
    }

    setIsExtracting(true);
    try {
      const res = await fetch('/api/textbook/bank', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'upsert_textbook_from_tree',
          textbookId: autoDiffReport.matchedBook.id,
          sourceRootFolderId: autoAnalysis.rootFolderId,
          sourceRootFolderName: autoAnalysis.rootFolderName,
          units: autoAnalysis.units,
          cascadeFullPublished,
        }),
      });
      const data = await res.json();
      if (data.success && data.textbook) {
        if (Array.isArray(data.cascadedPublishedBooks) && data.cascadedPublishedBooks.length > 0) {
          await setCachedTextbooks(data.cascadedPublishedBooks);
        }

        const lines = [
          `✅ '${data.textbook.name}' 교재 DB에 추가 업서트가 완료되었습니다!`,
          `• 신규 단원: +${data.addedUnitsCount}개 (기존 유지 ${data.matchedUnitsCount}개)`,
          `• 신규 문항: +${data.addedItemCount}문항 (기존 중복 건너뜀 ${data.skippedExistingCount}문항 · 총 ${data.totalItemCount}문항)`,
        ];
        if (Array.isArray(data.cascadedSummaries) && data.cascadedSummaries.length > 0) {
          lines.push('');
          lines.push('🔄 연결된 [DB 통째로] 실전 교재도 함께 자동 업데이트되었습니다:');
          for (const cs of data.cascadedSummaries) {
            lines.push(
              `  - ${cs.publishedTitle}: +${cs.addedUnitsCount}단원 · +${cs.addedItemCount}문항 (총 ${cs.totalAfterItemCount}문항 · 배정 학생 ${cs.assignedStudentCount}명 풀이 기록 유지)`
            );
            if (cs.missingChoiceBankCount > 0) {
              lines.push(`    ⚠️ 신규 중 객관식 뱅크 미등록 ${cs.missingChoiceBankCount}문항`);
            }
          }
        }
        if (Array.isArray(data.skippedNonFullBooks) && data.skippedNonFullBooks.length > 0) {
          lines.push('');
          lines.push(
            `ℹ️ 선별/믹스 실전 교재(${data.skippedNonFullBooks.map((b: { title: string }) => b.title).join(', ')})는 구성 보호를 위해 자동 반영하지 않았습니다. 필요 시 [교재 생성 및 배정]에서 반영하세요.`
          );
        }
        if (data.cascadeSkippedNoPermission) {
          lines.push('');
          lines.push('ℹ️ 실전 교재 쓰기 권한이 없어 실전 교재 연쇄 업서트는 건너뛰었습니다.');
        }

        alert(lines.join('\n'));
        await fetchTextbookData(selectedGrade, data.textbook.id);
        setRightAutoView('saved');
        setAutoSelectedFolderIds(new Set());
        setAutoExcludedFileIds(new Set());
        setUpsertTargetBookId(null);
        setIsAutoBookNameEdited(false);
      } else {
        alert(data.error || '교재 DB 업서트에 실패했습니다.');
      }
    } catch (e) {
      console.error('자동 업서트 오류:', e);
      alert('네트워크 오류가 발생했습니다.');
    } finally {
      setIsExtracting(false);
    }
  };

  // ── 수동 모드: 타깃 단원에 문항 담기 ──
  const handleExtractToActiveUnit = async () => {
    if (!currentTextbook || !activeTargetUnitId) {
      alert('문제를 담을 타깃 단원을 우측에서 먼저 선택해주세요!');
      return;
    }
    if (matchedItemsFromRanges.length === 0) {
      alert('추출할 문항이 없습니다. 좌측 폴더 체크 및 번호 구간을 확인해주세요.');
      return;
    }

    setIsExtracting(true);
    try {
      const res = await fetch('/api/textbook/bank', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          textbookId: currentTextbook.id,
          unitId: activeTargetUnitId,
          items: matchedItemsFromRanges,
        }),
      });
      const data = await res.json();
      if (data.success) {
        const targetName = activeTargetPath[activeTargetPath.length - 1]?.name || '선택 단원';
        alert(`성공! [${targetName}]에 ${data.addedCount}개 문항이 담겼습니다.`);
        await fetchTextbookData(selectedGrade, currentTextbook.id);
        setSelectedFolderIds(new Set());
      } else {
        alert(data.error || '문항 담기에 실패했습니다.');
      }
    } catch (e) {
      console.error('담기 실패:', e);
      alert('네트워크 오류가 발생했습니다.');
    } finally {
      setIsExtracting(false);
    }
  };

  const handleAddManualSelectedToUnit = async () => {
    if (!currentTextbook || !activeTargetUnitId) {
      alert('문제를 담을 타깃 단원을 우측에서 먼저 선택해주세요!');
      return;
    }
    if (selectedRawFiles.length === 0) return;

    setIsExtracting(true);
    try {
      const res = await fetch('/api/textbook/bank', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          textbookId: currentTextbook.id,
          unitId: activeTargetUnitId,
          items: selectedRawFiles,
        }),
      });
      const data = await res.json();
      if (data.success) {
        const targetName = activeTargetPath[activeTargetPath.length - 1]?.name || '선택 단원';
        alert(`선택된 ${data.addedCount}개 문항이 [${targetName}]에 담겼습니다.`);
        await fetchTextbookData(selectedGrade, currentTextbook.id);
        setSelectedRawFiles([]);
      } else {
        alert(data.error || '문항 담기 실패');
      }
    } catch (e) {
      console.error('수동 담기 오류:', e);
      alert('문항 담기 중 오류가 발생했습니다.');
    } finally {
      setIsExtracting(false);
    }
  };

  // ── 문항 미리보기 ──
  const handlePreviewFile = async (driveId: string) => {
    setPreviewFileId(driveId);
    setPreviewLoading(true);
    setPreviewHtml(null);
    try {
      const res = await fetch(`/api/drive/library/file?fileId=${encodeURIComponent(driveId)}&type=html`);
      const data = await res.json();
      if (data.success && data.data) setPreviewHtml(data.data);
    } catch (e) {
      console.error('Preview error:', e);
    } finally {
      setPreviewLoading(false);
    }
  };

  // ── 교재 생성 / 수정 / 삭제 ──
  const handleSaveBookModal = async () => {
    if (!bookModalName.trim()) {
      alert('교재명을 입력해주세요.');
      return;
    }

    setActionLoading(true);
    try {
      if (bookModalMode === 'create') {
        const res = await fetch('/api/textbook/bank', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'create_textbook',
            name: bookModalName.trim(),
            grade: bookModalGrade,
            description: bookModalDesc.trim(),
          }),
        });
        const data = await res.json();
        if (data.success) {
          setIsBookModalOpen(false);
          setRightAutoView('saved');
          await fetchTextbookData(selectedGrade, data.textbook.id);
        } else {
          alert(data.error || '교재 생성 실패');
        }
      } else if (bookModalMode === 'edit' && currentTextbook) {
        const res = await fetch('/api/textbook/bank', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'update_textbook',
            textbookId: currentTextbook.id,
            name: bookModalName.trim(),
            grade: bookModalGrade,
            description: bookModalDesc.trim(),
          }),
        });
        const data = await res.json();
        if (data.success) {
          setIsBookModalOpen(false);
          await fetchTextbookData(selectedGrade, currentTextbook.id);
        } else {
          alert(data.error || '교재 수정 실패');
        }
      }
    } catch (e) {
      console.error('교재 저장 실패:', e);
      alert('저장 중 오류가 발생했습니다.');
    } finally {
      setActionLoading(false);
    }
  };

  const handleDeleteTextbook = async () => {
    if (!currentTextbook) return;
    if (!confirm(`정말 '${currentTextbook.name}' 교재를 삭제하시겠습니까?\n수록된 모든 단원과 배치 문항도 함께 삭제됩니다.`)) {
      return;
    }

    setActionLoading(true);
    try {
      const res = await fetch('/api/textbook/bank', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'delete_textbook',
          textbookId: currentTextbook.id,
        }),
      });
      const data = await res.json();
      if (data.success) {
        alert('교재가 삭제되었습니다.');
        await fetchTextbookData(selectedGrade);
      }
    } catch (e) {
      console.error('교재 삭제 실패:', e);
    } finally {
      setActionLoading(false);
    }
  };

  // ── 범용 N단계 단원 CRUD ──
  const handleSaveUnitModal = async () => {
    if (!currentTextbook || !unitModalName.trim()) return;
    setActionLoading(true);
    try {
      if (unitModalMode === 'create') {
        const res = await fetch('/api/textbook/bank', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'add_unit',
            textbookId: currentTextbook.id,
            parentUnitId: unitModalParentId,
            name: unitModalName.trim(),
          }),
        });
        const data = await res.json();
        if (data.success) {
          setIsUnitModalOpen(false);
          await fetchTextbookData(selectedGrade, currentTextbook.id);
          if (data.unit?.id) setActiveTargetUnitId(data.unit.id);
        }
      } else if (unitModalMode === 'edit' && unitModalTargetId) {
        const res = await fetch('/api/textbook/bank', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'update_unit',
            textbookId: currentTextbook.id,
            unitId: unitModalTargetId,
            name: unitModalName.trim(),
          }),
        });
        const data = await res.json();
        if (data.success) {
          setIsUnitModalOpen(false);
          await fetchTextbookData(selectedGrade, currentTextbook.id);
        }
      }
    } catch (e) {
      console.error('단원 저장 실패:', e);
    } finally {
      setActionLoading(false);
    }
  };

  const handleDeleteUnit = async (unit: TextbookUnit) => {
    if (!currentTextbook) return;
    if (!confirm(`'${unit.code} ${unit.name}' 단원을 삭제하시겠습니까?\n하위 단원 및 배정된 문항이 모두 삭제됩니다.`)) return;
    try {
      const res = await fetch('/api/textbook/bank', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'delete_unit',
          textbookId: currentTextbook.id,
          unitId: unit.id,
        }),
      });
      const data = await res.json();
      if (data.success) {
        if (activeTargetUnitId === unit.id) setActiveTargetUnitId(null);
        await fetchTextbookData(selectedGrade, currentTextbook.id);
      }
    } catch (e) {
      console.error('단원 삭제 실패:', e);
    }
  };

  const handleMoveUnit = async (unitId: string, direction: 'up' | 'down') => {
    if (!currentTextbook) return;
    try {
      const res = await fetch('/api/textbook/bank', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'move_unit',
          textbookId: currentTextbook.id,
          unitId,
          direction,
        }),
      });
      const data = await res.json();
      if (data.success) {
        await fetchTextbookData(selectedGrade, currentTextbook.id);
      }
    } catch (e) {
      console.error('단원 순서 이동 실패:', e);
    }
  };

  const handleMoveItemInUnit = async (unitId: string, itemId: string, direction: 'up' | 'down') => {
    if (!currentTextbook) return;
    const unitItems = currentTextbookItems
      .filter((i) => getItemResolvedUnitId(i) === unitId)
      .sort((a, b) => (a.order_index || 0) - (b.order_index || 0));

    const idx = unitItems.findIndex((i) => i.id === itemId);
    if (idx === -1) return;
    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= unitItems.length) return;

    const temp = unitItems[idx];
    unitItems[idx] = unitItems[targetIdx];
    unitItems[targetIdx] = temp;

    try {
      const res = await fetch('/api/textbook/bank', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'reorder_items',
          textbookId: currentTextbook.id,
          unitId,
          orderedItemIds: unitItems.map((i) => i.id),
        }),
      });
      const data = await res.json();
      if (data.success) setAllItems(data.items);
    } catch (e) {
      console.error('문항 순서 이동 실패:', e);
    }
  };

  const handleDeleteItem = async (itemId: string) => {
    if (!confirm('이 문항을 교재에서 제외하시겠습니까?')) return;
    try {
      const res = await fetch('/api/textbook/bank', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete_item', itemId }),
      });
      const data = await res.json();
      if (data.success) setAllItems(data.items);
    } catch (e) {
      console.error('문항 삭제 실패:', e);
    }
  };

  // ── 텍스트 목차 일괄 파싱 생성 (수동 보조 기능) ──
  const handleParseAndApplyOutline = async () => {
    if (!currentTextbook || !batchOutlineText.trim()) return;

    const lines = batchOutlineText.split('\n').map((l) => l.trimEnd()).filter(Boolean);
    const parsedUnits: { name: string; minor_units: { name: string }[] }[] = [];
    let currentMajor: { name: string; minor_units: { name: string }[] } | null = null;

    lines.forEach((line) => {
      const trimmed = line.trim();
      const isIndented =
        line.startsWith(' ') || line.startsWith('\t') || line.startsWith('-') || line.startsWith('・');

      if (
        !isIndented &&
        (trimmed.startsWith('Ⅰ') ||
          trimmed.startsWith('Ⅱ') ||
          trimmed.startsWith('Ⅲ') ||
          trimmed.startsWith('Ⅳ') ||
          trimmed.match(/^[0-9]+단원/) ||
          trimmed.match(/^[0-9]+\./))
      ) {
        currentMajor = { name: trimmed, minor_units: [] };
        parsedUnits.push(currentMajor);
      } else if (currentMajor) {
        const cleanName = trimmed.replace(/^[-・*]\s*/, '');
        currentMajor.minor_units.push({ name: cleanName });
      } else {
        currentMajor = { name: 'Ⅰ. 기본 단원', minor_units: [{ name: trimmed }] };
        parsedUnits.push(currentMajor);
      }
    });

    if (parsedUnits.length === 0) {
      alert('목차 파싱 결과가 없습니다. 양식을 확인해주세요.');
      return;
    }

    setActionLoading(true);
    try {
      for (const maj of parsedUnits) {
        const majRes = await fetch('/api/textbook/bank', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'add_unit',
            textbookId: currentTextbook.id,
            parentUnitId: null,
            name: maj.name,
          }),
        });
        const majData = await majRes.json();
        if (majData.success && majData.unit) {
          for (const min of maj.minor_units) {
            await fetch('/api/textbook/bank', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                action: 'add_unit',
                textbookId: currentTextbook.id,
                parentUnitId: majData.unit.id,
                name: min.name,
              }),
            });
          }
        }
      }
      alert('목차가 성공적으로 생성되었습니다!');
      setIsBatchOutlineOpen(false);
      setBatchOutlineText('');
      await fetchTextbookData(selectedGrade, currentTextbook.id);
    } catch (e) {
      console.error('목차 일괄 생성 실패:', e);
      alert('목차 생성 중 오류가 발생했습니다.');
    } finally {
      setActionLoading(false);
    }
  };

  // 검색 키워드 하위 재귀 매칭 체크
  function nodeMatchesKeyword(node: ExamLibraryNode, kw: string): boolean {
    if (!kw) return true;
    const lower = kw.toLowerCase();
    if (node.name.toLowerCase().includes(lower)) return true;
    if (node.files?.some((f) => f.name.toLowerCase().includes(lower))) return true;
    if (node.subFolders?.some((sf) => nodeMatchesKeyword(sf, kw))) return true;
    return false;
  }

  // ── 좌측 원천 라이브러리 재귀 렌더러 ──
  const renderRawTree = (nodes: ExamLibraryNode[], depth: number = 0, parentPath: string = '') => {
    const sortedFolders = sortLibraryFolders(nodes.filter((n) => n.type === 'folder'));

    return (
      <div className={`space-y-1 ${depth > 0 ? 'ml-3 pl-2.5 border-l border-slate-200' : ''}`}>
        {sortedFolders.map((node) => {
          if (searchKeyword.trim() && !nodeMatchesKeyword(node, searchKeyword.trim())) {
            return null;
          }

          const currentPath = parentPath ? `${parentPath} > ${node.name}` : node.name;
          const isExpanded = expandedFolders.has(node.drive_id);
          const hasChildren =
            (node.subFolders && node.subFolders.length > 0) || (node.files && node.files.length > 0);
          const recursiveCount = countRecursiveFiles(node);

          const autoState = builderTrack === 'auto' ? getAutoFolderCheckState(node) : 'unchecked';
          const isManualChecked = builderTrack === 'manual' && selectedFolderIds.has(node.drive_id);
          const isHighlighted =
            builderTrack === 'auto' ? autoState !== 'unchecked' : isManualChecked;

          return (
            <div key={node.drive_id} className="text-xs">
              <div
                className={`flex items-center justify-between p-1.5 rounded-xl transition-all cursor-pointer select-none group ${
                  isHighlighted
                    ? 'bg-indigo-50/90 text-indigo-900 font-black border border-indigo-200 shadow-2xs'
                    : 'hover:bg-slate-100 text-slate-700 font-bold border border-transparent'
                }`}
                onClick={() => {
                  setExpandedFolders((prev) => {
                    const next = new Set(prev);
                    if (next.has(node.drive_id)) next.delete(node.drive_id);
                    else next.add(node.drive_id);
                    return next;
                  });
                }}
              >
                <div className="flex items-center gap-1.5 min-w-0 flex-1">
                  {hasChildren ? (
                    <span className="w-4 h-4 rounded flex items-center justify-center text-slate-400 group-hover:text-slate-700">
                      {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    </span>
                  ) : (
                    <div className="w-4 shrink-0" />
                  )}

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (builderTrack === 'auto') toggleAutoFolderCascade(node);
                      else toggleManualFolderSelection(node.drive_id);
                    }}
                    className="p-0.5 hover:scale-110 transition-transform cursor-pointer"
                    title={
                      builderTrack === 'auto'
                        ? '클릭 시 하위 전체 선택 / 다시 클릭 시 해제'
                        : '구간 추출 대상 폴더 선택'
                    }
                  >
                    {builderTrack === 'auto' ? (
                      autoState === 'checked' ? (
                        <CheckSquare size={15} className="text-indigo-600 fill-indigo-100" />
                      ) : autoState === 'partial' ? (
                        <MinusSquare size={15} className="text-indigo-500 fill-indigo-50" />
                      ) : (
                        <Square size={15} className="text-slate-400" />
                      )
                    ) : isManualChecked ? (
                      <CheckSquare size={15} className="text-indigo-600 fill-indigo-100" />
                    ) : (
                      <Square size={15} className="text-slate-400" />
                    )}
                  </button>

                  {isExpanded ? (
                    <FolderOpen size={15} className="text-amber-500 shrink-0" />
                  ) : (
                    <Folder size={15} className="text-amber-500 shrink-0" />
                  )}

                  <span className="truncate text-xs">{node.name}</span>
                  <span className="text-[10px] text-slate-400 font-normal shrink-0">
                    ({node.files?.length ? node.files.length : recursiveCount})
                  </span>
                </div>

                {builderTrack === 'auto' ? (
                  autoState === 'checked' ? (
                    <span className="text-[10px] bg-indigo-100 text-indigo-700 px-1.5 py-0.5 rounded-md font-extrabold shrink-0">
                      포함됨
                    </span>
                  ) : autoState === 'partial' ? (
                    <span className="text-[10px] bg-amber-100 text-amber-700 px-1.5 py-0.5 rounded-md font-extrabold shrink-0">
                      일부 선택
                    </span>
                  ) : null
                ) : (
                  isManualChecked && (
                    <span className="text-[10px] bg-indigo-100 text-indigo-700 px-1.5 py-0.5 rounded-md font-extrabold shrink-0">
                      구간 추출 대상
                    </span>
                  )
                )}
              </div>

              {isExpanded && (
                <div className="mt-1">
                  {node.subFolders && node.subFolders.length > 0 && renderRawTree(node.subFolders, depth + 1, currentPath)}

                  {node.files && node.files.length > 0 && (
                    <div className="ml-5 pl-2 border-l border-slate-200 space-y-1 mt-1">
                      {sortLibraryFiles(node.files).map((fileNode) => {
                        const kw = searchKeyword.trim().toLowerCase();
                        if (kw && !fileNode.name.toLowerCase().includes(kw) && !node.name.toLowerCase().includes(kw)) {
                          return null;
                        }

                        const fallbackNum = parseQuestionNum(fileNode.name);
                        const isFolderCheckedAuto = autoSelectedFolderIds.has(node.drive_id);
                        const isSelected =
                          builderTrack === 'auto'
                            ? isFolderCheckedAuto && !autoExcludedFileIds.has(fileNode.drive_id)
                            : selectedRawFiles.some((f) => f.drive_id === fileNode.drive_id);

                        return (
                          <div
                            key={fileNode.drive_id}
                            className={`flex items-center justify-between p-1 rounded-lg text-[11px] transition-colors cursor-pointer ${
                              isSelected
                                ? 'bg-indigo-50/80 text-indigo-900 font-bold border border-indigo-200'
                                : 'hover:bg-slate-100 text-slate-600'
                            }`}
                            onClick={() => {
                              if (builderTrack === 'auto') {
                                toggleAutoFileExclude(fileNode.drive_id, node.drive_id);
                              } else {
                                toggleRawFileSelection(fileNode, node, currentPath);
                              }
                            }}
                          >
                            <div className="flex items-center gap-1.5 min-w-0 flex-1">
                              <button type="button" className="p-0.5">
                                {isSelected ? (
                                  <CheckSquare size={13} className="text-indigo-600" />
                                ) : (
                                  <Square size={13} className="text-slate-300" />
                                )}
                              </button>
                              {fallbackNum !== null && (
                                <span className="w-6 h-4 rounded bg-slate-100 text-slate-500 text-[10px] font-black flex items-center justify-center shrink-0">
                                  {fallbackNum}번
                                </span>
                              )}
                              <span className="truncate">{fileNode.name}</span>
                            </div>

                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handlePreviewFile(fileNode.drive_id);
                              }}
                              className="p-1 text-slate-400 hover:text-indigo-600 hover:bg-white rounded transition-colors"
                              title="문제 미리보기"
                            >
                              <Eye size={12} />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  // ── 자동 생성 미리보기 재귀 렌더러 (기존 DB 비교 배지 포함) ──
  const renderAutoDraftPreview = (draftUnits: AutoDraftUnit[]) => {
    return (
      <div className="space-y-2.5">
        {draftUnits.map((unit) => {
          const badgeStyle = getDepthBadgeStyle(unit.depth);
          const shortLabel = getUnitShortDepthLabel(unit.depth);
          const hasChildren = unit.children.length > 0;
          const unitDiff = autoDiffReport?.unitDiffByTempId.get(unit.tempId);

          return (
            <div
              key={unit.tempId}
              className={`rounded-2xl border bg-white overflow-hidden ${
                unitDiff?.status === 'new'
                  ? 'border-emerald-300 bg-emerald-50/15 shadow-2xs'
                  : unitDiff?.status === 'partial'
                  ? 'border-indigo-300 bg-indigo-50/15 shadow-2xs'
                  : unit.depth === 1
                  ? 'border-slate-200 shadow-2xs'
                  : unit.depth === 2
                  ? 'border-indigo-100 bg-indigo-50/20'
                  : 'border-purple-100 bg-purple-50/20'
              }`}
            >
              <div className="px-3.5 py-2.5 flex items-center justify-between gap-2 bg-slate-50/70 border-b border-slate-100">
                <div className="flex items-center gap-2 min-w-0">
                  <span className={`text-[11px] font-black px-2 py-0.5 rounded-md shrink-0 ${badgeStyle}`}>
                    {shortLabel} · {unit.code}
                  </span>
                  <span className="font-black text-slate-800 text-xs sm:text-sm truncate">{unit.name}</span>
                  {unitDiff && (
                    <span
                      className={`text-[10px] font-black px-1.5 py-0.5 rounded border shrink-0 ${
                        unitDiff.status === 'new'
                          ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                          : unitDiff.status === 'partial'
                          ? 'bg-indigo-100 text-indigo-800 border-indigo-200'
                          : 'bg-slate-100 text-slate-500 border-slate-200'
                      }`}
                    >
                      {unitDiff.status === 'new'
                        ? 'NEW 단원'
                        : unitDiff.status === 'partial'
                        ? `+${unitDiff.newItemCount}문항 추가`
                        : '기존 유지'}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {unit.items.length > 0 && (
                    <span
                      className={`text-[11px] font-black px-2 py-0.5 rounded-md border ${
                        unitDiff
                          ? unitDiff.newItemCount > 0
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-slate-100 text-slate-500 border-slate-200'
                          : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      }`}
                    >
                      {unitDiff
                        ? `신규 ${unitDiff.newItemCount} / 전체 ${unit.items.length}문항`
                        : `${unit.items.length}문항 자동 수록`}
                    </span>
                  )}
                  {hasChildren && (
                    <span className="text-[10px] font-bold text-slate-400">
                      하위 {unit.children.length}개
                    </span>
                  )}
                </div>
              </div>

              {unit.items.length > 0 && (
                <div className="px-3.5 py-2 flex flex-wrap gap-1.5 bg-white">
                  {unit.items.slice(0, 8).map((item, idx) => {
                    const isNewItem = autoDiffReport ? autoDiffReport.newDriveIds.has(item.drive_id) : false;
                    return (
                      <span
                        key={`${item.drive_id}_${idx}`}
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${
                          autoDiffReport
                            ? isNewItem
                              ? 'bg-emerald-100 text-emerald-800 border-emerald-300 font-black'
                              : 'bg-slate-50 text-slate-400 border-slate-200'
                            : 'bg-slate-100 text-slate-600 border-slate-200'
                        }`}
                      >
                        {isNewItem ? '+ ' : ''}
                        {item.question_number !== null && item.question_number !== undefined
                          ? `${item.question_number}번`
                          : item.name}
                      </span>
                    );
                  })}
                  {unit.items.length > 8 && (
                    <span className="text-[10px] font-black text-indigo-600 px-1.5 py-0.5">
                      +{unit.items.length - 8}문항 더
                    </span>
                  )}
                </div>
              )}

              {hasChildren && <div className="p-2.5 space-y-2">{renderAutoDraftPreview(unit.children)}</div>}
            </div>
          );
        })}
      </div>
    );
  };

  // ── 우측 저장된 교재 N단계 재귀 빌더 렌더러 ──
  const renderSavedUnitTree = (units: TextbookUnit[]) => {
    return (
      <div className="space-y-2.5">
        {units.map((unit, idx) => {
          const isCollapsed = collapsedUnits.has(unit.id);
          const isTargetActive = activeTargetUnitId === unit.id;
          const directQuestions = currentTextbookItems
            .filter((i) => getItemResolvedUnitId(i) === unit.id)
            .sort((a, b) => (a.order_index || 0) - (b.order_index || 0));

          const hasChildren = unit.children && unit.children.length > 0;
          const totalCount = unit.totalItemCount ?? directQuestions.length;
          const isItemsExpanded =
            expandedItemLists.has(unit.id) || (directQuestions.length > 0 && directQuestions.length <= 6 && isTargetActive);

          const badgeStyle = getDepthBadgeStyle(unit.depth);
          const shortLabel = getUnitShortDepthLabel(unit.depth);

          return (
            <div
              key={unit.id}
              className={`rounded-2xl border overflow-hidden transition-all ${
                isTargetActive
                  ? 'border-2 border-indigo-500 bg-indigo-50/40 shadow-md shadow-indigo-100/50'
                  : unit.depth === 1
                  ? 'border-slate-200 bg-white shadow-2xs'
                  : 'border-slate-200/90 bg-white'
              }`}
            >
              {/* 단원 헤더 바 */}
              <div
                className={`p-3 flex items-center justify-between gap-2 ${
                  unit.depth === 1 ? 'bg-slate-50 border-b border-slate-100' : 'bg-slate-50/50 border-b border-slate-100/80'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  {(hasChildren || directQuestions.length > 0) && (
                    <button
                      type="button"
                      onClick={() => {
                        setCollapsedUnits((prev) => {
                          const next = new Set(prev);
                          if (next.has(unit.id)) next.delete(unit.id);
                          else next.add(unit.id);
                          return next;
                        });
                      }}
                      className="w-5 h-5 rounded-md bg-white border border-slate-200 flex items-center justify-center text-slate-500 shadow-2xs shrink-0 cursor-pointer"
                    >
                      {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                    </button>
                  )}

                  <div
                    className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer select-none"
                    onClick={() => setActiveTargetUnitId(unit.id)}
                  >
                    <span className={`text-[11px] font-black px-2 py-0.5 rounded-md shrink-0 ${badgeStyle}`}>
                      {shortLabel} · {unit.code}
                    </span>
                    <span className={`font-black text-slate-800 truncate ${unit.depth === 1 ? 'text-sm' : 'text-xs'}`}>
                      {unit.name}
                    </span>
                    {builderTrack === 'manual' &&
                      (isTargetActive ? (
                        <span className="text-[10px] font-black bg-indigo-600 text-white px-2 py-0.5 rounded-md flex items-center gap-1 shadow-2xs shrink-0">
                          <Sparkles size={10} />
                          <span>매핑 타깃</span>
                        </span>
                      ) : (
                        <span className="text-[10px] text-slate-400 hover:text-indigo-600 underline font-bold shrink-0 hidden sm:inline">
                          (타깃 지정)
                        </span>
                      ))}
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <span className="text-[11px] font-black text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-md">
                    {totalCount}문항
                  </span>

                  <button
                    type="button"
                    onClick={() => {
                      setUnitModalMode('create');
                      setUnitModalName('');
                      setUnitModalParentId(unit.id);
                      setUnitModalTargetId(null);
                      setUnitModalDepthLabel(getUnitShortDepthLabel(unit.depth + 1));
                      setIsUnitModalOpen(true);
                    }}
                    className="px-2 py-1 bg-white hover:bg-indigo-50 border border-slate-200 hover:border-indigo-200 text-indigo-600 rounded-lg text-[10px] font-black transition-colors cursor-pointer"
                    title="하위 단원 추가"
                  >
                    + 하위
                  </button>

                  <button
                    type="button"
                    onClick={() => handleMoveUnit(unit.id, 'up')}
                    disabled={idx === 0}
                    className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-20 cursor-pointer"
                    title="위로 이동"
                  >
                    <ArrowUp size={12} />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleMoveUnit(unit.id, 'down')}
                    disabled={idx === units.length - 1}
                    className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-20 cursor-pointer"
                    title="아래로 이동"
                  >
                    <ArrowDown size={12} />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setUnitModalMode('edit');
                      setUnitModalName(unit.name);
                      setUnitModalParentId(unit.parent_id);
                      setUnitModalTargetId(unit.id);
                      setUnitModalDepthLabel(shortLabel);
                      setIsUnitModalOpen(true);
                    }}
                    className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                    title="단원명 수정"
                  >
                    <Edit3 size={12} />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteUnit(unit)}
                    className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                    title="단원 삭제"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>

              {/* 단원 본문 (직속 문항 + 하위 단원) */}
              {!isCollapsed && (
                <div className="p-3 space-y-2.5 bg-slate-50/20">
                  {directQuestions.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold text-slate-500">
                          수록 문항 {directQuestions.length}개
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setExpandedItemLists((prev) => {
                              const next = new Set(prev);
                              if (next.has(unit.id)) next.delete(unit.id);
                              else next.add(unit.id);
                              return next;
                            });
                          }}
                          className="text-[11px] font-black text-indigo-600 hover:underline cursor-pointer"
                        >
                          {isItemsExpanded ? '문항 목록 접기 ▲' : `문항 목록 펼치기 (${directQuestions.length}) ▼`}
                        </button>
                      </div>

                      {isItemsExpanded && (
                        <div className="space-y-1.5 pt-1">
                          {directQuestions.map((q, qIdx) => (
                            <div
                              key={q.id}
                              className="flex items-center justify-between p-2 rounded-xl bg-white border border-slate-200/80 hover:border-slate-300 text-xs transition-colors"
                            >
                              <div className="flex items-center gap-2 min-w-0 flex-1">
                                <span className="w-5 h-5 rounded-md bg-indigo-50 text-indigo-700 font-black text-[10px] flex items-center justify-center shrink-0 border border-indigo-100">
                                  {qIdx + 1}
                                </span>
                                <span className="font-bold text-slate-800 truncate">{q.name}</span>
                                {q.folder_name && (
                                  <span className="text-[10px] text-slate-400 bg-slate-100 px-1.5 py-0.5 rounded shrink-0">
                                    {q.folder_name}
                                  </span>
                                )}
                              </div>

                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => handlePreviewFile(q.drive_id)}
                                  className="p-1 text-slate-400 hover:text-indigo-600 hover:bg-slate-50 rounded cursor-pointer"
                                  title="미리보기"
                                >
                                  <Eye size={12} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleMoveItemInUnit(unit.id, q.id, 'up')}
                                  disabled={qIdx === 0}
                                  className="p-1 text-slate-300 hover:text-slate-600 disabled:opacity-20 cursor-pointer"
                                  title="순서 위로"
                                >
                                  <ArrowUp size={11} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleMoveItemInUnit(unit.id, q.id, 'down')}
                                  disabled={qIdx === directQuestions.length - 1}
                                  className="p-1 text-slate-300 hover:text-slate-600 disabled:opacity-20 cursor-pointer"
                                  title="순서 아래로"
                                >
                                  <ArrowDown size={11} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteItem(q.id)}
                                  className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                                  title="교재에서 제외"
                                >
                                  <Trash2 size={12} />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {hasChildren && renderSavedUnitTree(unit.children)}

                  {!hasChildren && directQuestions.length === 0 && (
                    <div className="text-[11px] text-slate-400 text-center py-3 bg-slate-50/80 rounded-lg border border-dashed border-slate-200">
                      {builderTrack === 'manual' && isTargetActive ? (
                        <span className="text-indigo-600 font-bold">
                          👈 좌측 원천 라이브러리에서 문제를 체크하고 추출 버튼을 누르면 이곳에 담깁니다.
                        </span>
                      ) : (
                        <span>수록된 문항이 없습니다. (단원을 클릭해 타깃 지정 또는 하위 단원을 추가하세요)</span>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  const activeSelectionCount =
    builderTrack === 'auto' ? autoSelectedFolderIds.size : selectedFolderIds.size;

  return (
    <div className="p-6 md:p-8 max-w-[1600px] mx-auto space-y-6 animate-in fade-in duration-300">
      {/* ── 1. 상단 타이틀 헤더 & 학년 선택 탭 ── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <div className="flex items-center gap-3 mb-1 flex-wrap">
            <div className="w-10 h-10 bg-gradient-to-br from-indigo-600 to-purple-600 text-white rounded-xl flex items-center justify-center font-black shadow-lg shadow-indigo-200">
              <BookOpen size={22} />
            </div>
            <h1 className="text-2xl font-black text-slate-800 tracking-tight">교재자료 DB 구축</h1>
            <span className="text-xs px-2.5 py-1 bg-indigo-50 text-indigo-600 border border-indigo-200 rounded-full font-bold">
              수동 · 자동 투트랙 교재 빌딩 센터
            </span>
          </div>
          <p className="text-xs md:text-sm font-medium text-slate-500">
            원천 DB 폴더 구조를 자동 분석해 <strong>[1 / 1.1 / 1.1.1 / 1.1.1.1]</strong> 계층으로 한 번에 교재 DB를 생성하거나, 수동으로 단원별 문항을 구성합니다.
          </p>
        </div>

        <div className="flex items-center gap-1.5 bg-slate-100 p-1.5 rounded-2xl shrink-0">
          {GRADES.map((g) => (
            <button
              key={g}
              onClick={() => setSelectedGrade(g)}
              className={`px-4 py-2 rounded-xl text-xs font-black transition-all cursor-pointer ${
                selectedGrade === g
                  ? 'bg-white text-indigo-600 shadow-sm scale-105'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              {g}
            </button>
          ))}
        </div>
      </div>

      {/* ── 2. 투트랙 컨트롤 배너 (자동 구축 vs 수동 구축) ── */}
      <div className="bg-gradient-to-r from-indigo-50/80 via-white to-purple-50/80 border-2 border-indigo-200/90 rounded-3xl p-5 md:p-6 shadow-xs space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-indigo-100 pb-3.5">
          {/* 투트랙 세그먼트 스위치 */}
          <div className="inline-flex items-center bg-slate-100/90 p-1 rounded-2xl border border-slate-200 self-start">
            <button
              type="button"
              onClick={() => setBuilderTrack('auto')}
              className={`px-4 py-2 rounded-xl text-xs font-black flex items-center gap-1.5 transition-all cursor-pointer ${
                builderTrack === 'auto'
                  ? 'bg-gradient-to-r from-indigo-600 to-purple-600 text-white shadow-md shadow-indigo-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Wand2 size={14} />
              <span>⚡ 자동 구축 (폴더 구조 → 새 교재 DB 일괄 생성)</span>
            </button>
            <button
              type="button"
              onClick={() => setBuilderTrack('manual')}
              className={`px-4 py-2 rounded-xl text-xs font-black flex items-center gap-1.5 transition-all cursor-pointer ${
                builderTrack === 'manual'
                  ? 'bg-slate-800 text-white shadow-md'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Wrench size={14} />
              <span>🛠 수동 구축 (단원 직접 작성 · 번호 구간 추출)</span>
            </button>
          </div>

          {/* 우측 요약 배지 */}
          <div className="flex items-center gap-2 flex-wrap">
            {builderTrack === 'auto' ? (
              autoAnalysis ? (
                <>
                  <span className="px-3 py-1.5 bg-white border border-indigo-200 rounded-xl text-xs font-bold text-slate-700 shadow-2xs flex items-center gap-1.5">
                    <GitBranch size={14} className="text-indigo-600" />
                    <span>감지된 깊이:</span>
                    <strong className="text-indigo-600 font-black">{autoAnalysis.detectedMaxDepth}겹</strong>
                  </span>
                  <span className="px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-600 shadow-2xs flex items-center gap-1.5">
                    <Layers size={14} className="text-purple-600" />
                    <span>생성 단원:</span>
                    <strong className="text-purple-600 font-black">{autoAnalysis.totalUnitCount}개</strong>
                  </span>
                  <span className="px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-600 shadow-2xs flex items-center gap-1.5">
                    <Sparkles size={14} className="text-emerald-600" />
                    <span>수록 예정:</span>
                    <strong className="text-emerald-600 font-black">{autoAnalysis.totalItemCount}문제</strong>
                  </span>
                </>
              ) : (
                <span className="text-xs font-bold text-indigo-600 bg-indigo-50 px-3 py-1.5 rounded-xl border border-indigo-200">
                  👈 좌측에서 교재 폴더(예: rpm)를 1번 클릭하면 구조가 자동 분석됩니다
                </span>
              )
            ) : (
              <>
                <span className="px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-600 shadow-2xs flex items-center gap-1.5">
                  <Folder size={14} className="text-indigo-600" />
                  <span>선택된 폴더:</span>
                  <strong className="text-indigo-600 font-black">{selectedFolderIds.size}개</strong>
                </span>
                <span className="px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-600 shadow-2xs flex items-center gap-1.5">
                  <Sparkles size={14} className="text-purple-600" />
                  <span>추출 예상 문항:</span>
                  <strong className="text-purple-600 font-black">{matchedItemsFromRanges.length}문제</strong>
                </span>
              </>
            )}
          </div>
        </div>

        {/* 트랙별 컨트롤 영역 */}
        {builderTrack === 'auto' ? (
          autoAnalysis ? (
            <div className="space-y-3">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                {/* 대상 교재 DB 선택 / 새 교재명 입력 + 매핑 깊이 요약 */}
                <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-1 min-w-0">
                  {textbooks.length > 0 && (
                    <div className="flex items-center gap-2 bg-white border border-emerald-200 rounded-2xl px-3 py-1.5 shadow-2xs shrink-0">
                      <span
                        className={`text-[11px] font-black px-2 py-0.5 rounded-md shrink-0 ${
                          autoDiffReport ? 'bg-emerald-600 text-white' : 'bg-slate-600 text-white'
                        }`}
                      >
                        {autoDiffReport ? '기존 DB 자동 매칭' : '반영 대상'}
                      </span>
                      <select
                        value={resolvedUpsertTargetBook ? resolvedUpsertTargetBook.id : '__NEW__'}
                        onChange={(e) => setUpsertTargetBookId(e.target.value)}
                        className="text-xs font-black text-slate-800 bg-transparent focus:outline-none cursor-pointer max-w-[190px]"
                      >
                        <option value="__NEW__">+ 새 교재 DB로 새로 생성</option>
                        {matchedExistingBooks.map((b) => (
                          <option key={`m_${b.id}`} value={b.id}>
                            ★ 기존: {b.name} (일치)
                          </option>
                        ))}
                        {textbooks
                          .filter((b) => !matchedExistingBooks.some((m) => m.id === b.id))
                          .map((b) => (
                            <option key={b.id} value={b.id}>
                              기존: {b.name}
                            </option>
                          ))}
                      </select>
                    </div>
                  )}

                  {!autoDiffReport && (
                    <div className="flex items-center gap-2 bg-white border border-indigo-200 rounded-2xl px-3 py-1.5 shadow-2xs flex-1 max-w-md">
                      <span className="text-[11px] font-black bg-indigo-600 text-white px-2 py-0.5 rounded-md shrink-0">
                        새 교재 DB명
                      </span>
                      <input
                        type="text"
                        value={autoBookName}
                        onChange={(e) => {
                          setIsAutoBookNameEdited(true);
                          setAutoBookName(e.target.value);
                        }}
                        placeholder="예: [공수1] RPM"
                        className="w-full text-xs font-black text-slate-800 focus:outline-none bg-transparent"
                      />
                    </div>
                  )}

                  {/* 감지된 깊이 / 비교 안내 배지 */}
                  <div className="text-xs font-bold text-slate-600 bg-white border border-slate-200 rounded-2xl px-3 py-2 flex items-center gap-2">
                    <CheckCircle2
                      size={14}
                      className={autoDiffReport ? 'text-indigo-600 shrink-0' : 'text-emerald-600 shrink-0'}
                    />
                    <span>
                      {autoDiffReport ? (
                        <>
                          기존 <strong>{autoDiffReport.existingItemCount}문항</strong> 유지 ·{' '}
                          <strong className="text-emerald-700">
                            +{autoDiffReport.newUnitCount}단원 · +{autoDiffReport.newItemCount}문항 신규
                          </strong>
                        </>
                      ) : (
                        <>
                          {autoAnalysis.detectedMaxDepth === 1 && '1겹 구조 → 대단원(1, 2, 3...) 자동 생성'}
                          {autoAnalysis.detectedMaxDepth === 2 && '2겹 구조 → 대·중(1.1, 1.2...) 자동 생성'}
                          {autoAnalysis.detectedMaxDepth === 3 && '3겹 구조 → 대·중·소(1.1.1...) 3중 구조 생성'}
                          {autoAnalysis.detectedMaxDepth >= 4 &&
                            (autoDeepPolicy === 'cap3'
                              ? `${autoAnalysis.detectedMaxDepth}겹 감지 → 대·중·소(1.1.1)에 하위 문항 통합`
                              : `${autoAnalysis.detectedMaxDepth}겹 감지 → 1.1.1.1 다단계 깊이 유지`)}
                        </>
                      )}
                    </span>
                  </div>
                </div>

                {/* 실행 버튼 */}
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setAutoUseRangeFilter((v) => !v)}
                    className={`px-3 py-2.5 rounded-2xl text-xs font-black border transition-colors cursor-pointer ${
                      autoUseRangeFilter
                        ? 'bg-indigo-100 border-indigo-300 text-indigo-700'
                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <Filter size={13} className="inline mr-1" />
                    번호 구간 필터 {autoUseRangeFilter ? 'ON' : 'OFF'}
                  </button>

                  {autoDiffReport ? (
                    <button
                      type="button"
                      onClick={handleAutoUpsertTextbook}
                      disabled={
                        isExtracting ||
                        (autoDiffReport.newUnitCount === 0 && autoDiffReport.newItemCount === 0)
                      }
                      className="px-6 py-3 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 disabled:opacity-40 text-white rounded-2xl text-xs font-black transition-all shadow-lg shadow-emerald-200 flex items-center gap-2 cursor-pointer disabled:cursor-not-allowed"
                    >
                      {isExtracting ? (
                        <>
                          <Loader2 size={15} className="animate-spin" />
                          <span>증분 업서트 중...</span>
                        </>
                      ) : autoDiffReport.newUnitCount === 0 && autoDiffReport.newItemCount === 0 ? (
                        <>
                          <CheckCircle2 size={15} />
                          <span>이미 최신 상태 (변경 없음)</span>
                        </>
                      ) : (
                        <>
                          <GitBranch size={15} />
                          <span>
                            기존 DB에 +{autoDiffReport.newUnitCount}단원 · +{autoDiffReport.newItemCount}문항 업서트
                          </span>
                          <ArrowRight size={15} />
                        </>
                      )}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleAutoCreateTextbook}
                      disabled={isExtracting || autoAnalysis.totalItemCount === 0}
                      className="px-6 py-3 bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700 disabled:opacity-40 text-white rounded-2xl text-xs font-black transition-all shadow-lg shadow-indigo-200 flex items-center gap-2 cursor-pointer disabled:cursor-not-allowed"
                    >
                      {isExtracting ? (
                        <>
                          <Loader2 size={15} className="animate-spin" />
                          <span>새 교재 DB 생성 중...</span>
                        </>
                      ) : (
                        <>
                          <Wand2 size={15} />
                          <span>목차 + {autoAnalysis.totalItemCount}문항 새 교재 DB 생성</span>
                          <ArrowRight size={15} />
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>

              {/* 4겹 이상(소단원 하위 폴더 감지 시) 구조 선택 바 */}
              {autoAnalysis.hasDeepSubfolders && (
                <div className="bg-amber-50/90 border border-amber-200 rounded-2xl p-3 flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-xs font-black text-amber-900">
                    <AlertTriangle size={16} className="text-amber-600 shrink-0" />
                    <span>
                      소단원 하위에 추가 폴더({autoAnalysis.detectedMaxDepth}겹)가 감지되었습니다. 구조 방식을 선택하세요:
                    </span>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => setAutoDeepPolicy('cap3')}
                      className={`px-3 py-1.5 rounded-xl text-xs font-black border transition-all cursor-pointer ${
                        autoDeepPolicy === 'cap3'
                          ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      대·중·소(1.1.1) 3중 구조 + 소 하위에 모두 넣기 (추천)
                    </button>
                    <button
                      type="button"
                      onClick={() => setAutoDeepPolicy('preserve')}
                      className={`px-3 py-1.5 rounded-xl text-xs font-black border transition-all cursor-pointer ${
                        autoDeepPolicy === 'preserve'
                          ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {autoAnalysis.detectedMaxDepth}겹 깊이 그대로 유지 (1.1.1.1...)
                    </button>
                  </div>
                </div>
              )}

              {/* 선택 번호 구간 필터 (ON일 때만 표시) */}
              {autoUseRangeFilter && (
                <div className="flex items-center gap-2 flex-wrap bg-white border border-indigo-100 rounded-2xl p-2.5">
                  <span className="text-xs font-black text-slate-600 px-1">추출 번호 구간:</span>
                  {numberRanges.map((range) => (
                    <div key={range.id} className="flex items-center gap-1 bg-slate-50 border border-slate-200 px-2.5 py-1 rounded-xl">
                      <input
                        type="number"
                        min="1"
                        value={range.start}
                        onChange={(e) => updateNumberRange(range.id, 'start', e.target.value)}
                        className="w-12 text-center text-xs font-black text-indigo-700 bg-white border border-slate-200 rounded-md py-0.5"
                      />
                      <span className="text-xs text-slate-400 font-black">~</span>
                      <input
                        type="number"
                        min="1"
                        value={range.end}
                        onChange={(e) => updateNumberRange(range.id, 'end', e.target.value)}
                        className="w-12 text-center text-xs font-black text-indigo-700 bg-white border border-slate-200 rounded-md py-0.5"
                      />
                      <span className="text-xs font-bold text-slate-600">번</span>
                      {numberRanges.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removeNumberRange(range.id)}
                          className="ml-1 text-slate-400 hover:text-rose-500 text-xs font-bold cursor-pointer"
                        >
                          ✕
                        </button>
                      )}
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={addNumberRange}
                    className="px-2.5 py-1 text-xs font-bold text-indigo-600 border border-dashed border-indigo-300 rounded-xl hover:bg-indigo-50 cursor-pointer"
                  >
                    + 구간 추가
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-500 bg-white/80 border border-indigo-100 rounded-2xl p-3.5">
              <div className="space-y-0.5">
                <p className="font-bold text-slate-700">
                  1️⃣ 좌측에서 원천 폴더(예: <strong className="text-indigo-600">공수1 &gt; rpm</strong>)를 한 번만 체크하면 하위 폴더·문항이 자동 선택됩니다. (필요 없는 단원·문항만 개별 해제)
                </p>
                <p className="text-[11px] text-slate-500">
                  2️⃣ 폴더 깊이(1겹 <code className="bg-slate-100 px-1 rounded">1</code> / 2겹 <code className="bg-slate-100 px-1 rounded">1.1</code> / 3겹 <code className="bg-slate-100 px-1 rounded">1.1.1</code> / 4겹 이상 <code className="bg-slate-100 px-1 rounded">선택</code>)를 자동 분석해 새 교재 DB를 만듭니다.
                </p>
              </div>
            </div>
          )
        ) : (
          /* ── 수동 구축 모드: 기존 번호 구간 추출기 ── */
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pt-1">
            <div className="flex items-center gap-3 flex-wrap flex-1">
              <div className="flex items-center gap-1.5 text-xs font-black text-slate-700">
                <Filter size={14} className="text-indigo-600" />
                <span>추출 번호 구간:</span>
              </div>

              {numberRanges.map((range) => (
                <div
                  key={range.id}
                  className="flex items-center gap-1.5 bg-white border border-indigo-200 px-3 py-1.5 rounded-2xl shadow-2xs"
                >
                  <input
                    type="number"
                    min="1"
                    placeholder="시작"
                    value={range.start}
                    onChange={(e) => updateNumberRange(range.id, 'start', e.target.value)}
                    className="w-14 px-2 py-1 bg-slate-50 border border-slate-200 rounded-lg text-center font-black text-indigo-700 text-xs focus:outline-none focus:border-indigo-600 focus:bg-white transition-colors"
                  />
                  <span className="text-xs font-black text-slate-400">~</span>
                  <input
                    type="number"
                    min="1"
                    placeholder="종료"
                    value={range.end}
                    onChange={(e) => updateNumberRange(range.id, 'end', e.target.value)}
                    className="w-14 px-2 py-1 bg-slate-50 border border-slate-200 rounded-lg text-center font-black text-indigo-700 text-xs focus:outline-none focus:border-indigo-600 focus:bg-white transition-colors"
                  />
                  <span className="text-xs font-bold text-slate-600">번</span>

                  {numberRanges.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeNumberRange(range.id)}
                      className="ml-1 text-slate-300 hover:text-rose-500 font-bold cursor-pointer"
                    >
                      ✕
                    </button>
                  )}
                </div>
              ))}

              <button
                type="button"
                onClick={addNumberRange}
                className="px-2.5 py-1.5 bg-white hover:bg-slate-50 border border-dashed border-indigo-300 rounded-xl text-xs font-bold text-indigo-600 transition-colors cursor-pointer"
              >
                + 구간 추가
              </button>
            </div>

            <div className="flex items-center gap-3 flex-wrap">
              <div className="px-3.5 py-2 bg-white border-2 border-indigo-300 rounded-2xl shadow-2xs flex items-center gap-2">
                <span className="text-[10px] bg-indigo-600 text-white font-black px-2 py-0.5 rounded-md">
                  🎯 매핑 대상 단원
                </span>
                <span className="text-xs font-black text-slate-800">
                  {activeTargetPath.length > 0 ? (
                    activeTargetPath.map((u, i) => (
                      <React.Fragment key={u.id}>
                        {i > 0 && <span className="text-slate-400 mx-1">&gt;</span>}
                        <span className={i === activeTargetPath.length - 1 ? 'text-indigo-600' : 'text-slate-500'}>
                          {u.name}
                        </span>
                      </React.Fragment>
                    ))
                  ) : (
                    <span className="text-rose-500 font-bold">(우측에서 단원을 먼저 선택하세요)</span>
                  )}
                </span>
              </div>

              <button
                type="button"
                onClick={handleExtractToActiveUnit}
                disabled={isExtracting || activeTargetPath.length === 0 || selectedFolderIds.size === 0 || matchedItemsFromRanges.length === 0}
                className="px-6 py-3.5 bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700 disabled:opacity-40 text-white rounded-2xl text-xs font-black transition-all shadow-lg shadow-indigo-200 flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
              >
                {isExtracting ? (
                  <>
                    <Loader2 size={16} className="animate-spin" />
                    <span>단원으로 문항 담는 중...</span>
                  </>
                ) : (
                  <>
                    <Sparkles size={16} />
                    <span>
                      {selectedFolderIds.size > 0
                        ? `선택한 단원에 ${matchedItemsFromRanges.length}개 문항 일괄 담기`
                        : '왼쪽 폴더를 체크해주세요'}
                    </span>
                    <ArrowRight size={16} />
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ── 3. 메인 2분할 레이아웃: 좌측(원천 DB) vs 우측(교재 DB 빌더/미리보기) ── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* ── 좌측: 원천 DB 라이브러리 (5 / 12) ── */}
        <div className="lg:col-span-5 bg-white rounded-3xl border border-slate-200 p-6 shadow-xs space-y-4 min-h-[680px] flex flex-col">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100 flex-wrap gap-2">
            <div>
              <h3 className="font-black text-slate-800 text-base flex items-center gap-2">
                <FolderOpen size={18} className="text-amber-500" />
                <span>{selectedGrade} 원천 DB 라이브러리</span>
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                {builderTrack === 'auto'
                  ? '폴더를 1번 클릭하면 하위 전체가 자동 선택되며, 제외할 항목만 개별 해제할 수 있습니다.'
                  : '폴더 체크박스를 선택하면 상단 구간 추출기로 원하는 단원에 한번에 담을 수 있습니다.'}
              </p>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleSelectAllFolders}
                className="px-2.5 py-1 text-xs bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl transition-colors cursor-pointer"
              >
                전체 폴더 선택
              </button>
              {activeSelectionCount > 0 && (
                <button
                  type="button"
                  onClick={handleDeselectAllFolders}
                  className="px-2.5 py-1 text-xs text-rose-500 hover:bg-rose-50 font-bold rounded-xl transition-colors cursor-pointer"
                >
                  선택 해제 ({activeSelectionCount})
                </button>
              )}
            </div>
          </div>

          <div className="relative">
            <Search size={14} className="absolute left-3 top-3 text-slate-400" />
            <input
              type="text"
              placeholder="원천 폴더 또는 문항 검색..."
              value={searchKeyword}
              onChange={(e) => setSearchKeyword(e.target.value)}
              className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 focus:outline-none focus:bg-white focus:border-indigo-600 transition-colors"
            />
          </div>

          <div className="flex-1 overflow-y-auto max-h-[520px] pr-1 scrollbar-thin">
            {loadingRaw ? (
              <div className="py-24 text-center space-y-3">
                <Loader2 size={30} className="animate-spin text-indigo-600 mx-auto" />
                <p className="text-xs text-slate-400 font-bold">{selectedGrade} 원천 라이브러리를 동기화 중...</p>
              </div>
            ) : rawTree.length === 0 ? (
              <div className="py-20 text-center space-y-2 text-slate-400">
                <Folder size={32} className="mx-auto opacity-30" />
                <p className="text-xs">{selectedGrade}에 등록된 원천 라이브러리가 없습니다.</p>
              </div>
            ) : (
              renderRawTree(rawTree)
            )}
          </div>

          {/* 하단 액션 요약 */}
          {builderTrack === 'auto' && autoAnalysis && (
            <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2 bg-indigo-50/70 p-3 rounded-2xl">
              {autoDiffReport ? (
                <>
                  <span className="text-xs font-bold text-slate-700">
                    비교 결과:{' '}
                    <strong className="text-emerald-600 font-black">
                      +{autoDiffReport.newUnitCount}단원 · +{autoDiffReport.newItemCount}문항 신규
                    </strong>{' '}
                    <span className="text-slate-500">(기존 {autoDiffReport.existingItemCount}문항 유지)</span>
                  </span>
                  <button
                    type="button"
                    onClick={handleAutoUpsertTextbook}
                    disabled={
                      isExtracting ||
                      (autoDiffReport.newUnitCount === 0 && autoDiffReport.newItemCount === 0)
                    }
                    className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs rounded-xl shadow-xs transition-colors flex items-center gap-1 cursor-pointer disabled:opacity-40"
                  >
                    <span>기존 DB 업서트</span>
                    <ArrowRight size={13} />
                  </button>
                </>
              ) : (
                <>
                  <span className="text-xs font-bold text-slate-700">
                    자동 선택: <strong className="text-indigo-600 font-black">{autoAnalysis.totalUnitCount}개 단원</strong> ·{' '}
                    <strong className="text-purple-600 font-black">{autoAnalysis.totalItemCount}문항</strong>
                  </span>
                  <button
                    type="button"
                    onClick={handleAutoCreateTextbook}
                    disabled={isExtracting || autoAnalysis.totalItemCount === 0}
                    className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs rounded-xl shadow-xs transition-colors flex items-center gap-1 cursor-pointer disabled:opacity-40"
                  >
                    <span>새 교재 DB 생성</span>
                    <ArrowRight size={13} />
                  </button>
                </>
              )}
            </div>
          )}

          {builderTrack === 'manual' && selectedRawFiles.length > 0 && (
            <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2 bg-indigo-50/50 p-3 rounded-2xl">
              <span className="text-xs font-bold text-slate-600">
                수동 선택: <strong className="text-indigo-600 font-black">{selectedRawFiles.length}개</strong>
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedRawFiles([])}
                  className="text-xs text-slate-400 hover:text-slate-600 font-bold cursor-pointer"
                >
                  비우기
                </button>
                <button
                  type="button"
                  onClick={handleAddManualSelectedToUnit}
                  disabled={activeTargetPath.length === 0 || isExtracting}
                  className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs rounded-xl shadow-xs transition-colors flex items-center gap-1 cursor-pointer disabled:opacity-40"
                >
                  <span>타깃 단원에 담기</span>
                  <ArrowRight size={13} />
                </button>
              </div>
            </div>
          )}
        </div>

        {/* ── 우측: 교재 목차 & 단원별 빌더 / 자동 구조 미리보기 (7 / 12) ── */}
        <div className="lg:col-span-7 bg-white rounded-3xl border border-slate-200 p-6 shadow-xs space-y-5 min-h-[680px] flex flex-col">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100 flex-wrap gap-2">
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <BookMarked size={18} className="text-indigo-600" />
                <h3 className="font-black text-slate-800 text-base">교재 목차 &amp; 단원별 빌더</h3>
                <span className="text-[10px] bg-slate-100 text-slate-600 px-2 py-0.5 rounded-md font-extrabold">
                  1~N단계 유연 계층 구조
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                자동 생성된 교재 DB와 수동 생성 교재를 모두 이 화면에서 확인·수정할 수 있습니다.
              </p>
            </div>

            <div className="flex items-center gap-2">
              {builderTrack === 'auto' && autoAnalysis && (
                <div className="inline-flex bg-slate-100 p-1 rounded-xl border border-slate-200">
                  <button
                    type="button"
                    onClick={() => setRightAutoView('preview')}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-black cursor-pointer ${
                      rightAutoView === 'preview' ? 'bg-white text-indigo-600 shadow-2xs' : 'text-slate-500'
                    }`}
                  >
                    ⚡ 생성 미리보기
                  </button>
                  <button
                    type="button"
                    onClick={() => setRightAutoView('saved')}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-black cursor-pointer ${
                      rightAutoView === 'saved' ? 'bg-white text-indigo-600 shadow-2xs' : 'text-slate-500'
                    }`}
                  >
                    📚 저장된 DB ({textbooks.length})
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  setBookModalMode('create');
                  setBookModalName('');
                  setBookModalGrade(selectedGrade);
                  setBookModalDesc('');
                  setIsBookModalOpen(true);
                }}
                className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black shadow-xs transition-all flex items-center gap-1.5 cursor-pointer"
              >
                <Plus size={14} />
                <span>+ 수동 새 교재</span>
              </button>
            </div>
          </div>

          {/* ── 분기 A: 자동 모드 생성 / 기존 DB 증분 업서트 미리보기 ── */}
          {builderTrack === 'auto' && autoAnalysis && rightAutoView === 'preview' ? (
            <div className="flex-1 flex flex-col space-y-4">
              {autoDiffReport ? (
                <div className="bg-gradient-to-r from-emerald-50 to-teal-50 border border-emerald-200 rounded-2xl p-4 flex items-center justify-between gap-3 flex-wrap">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-600 to-teal-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                      <GitBranch size={20} />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-black text-slate-900 text-sm truncate">
                          {autoDiffReport.matchedBook.name}
                        </span>
                        <span className="text-[10px] bg-emerald-100 text-emerald-800 border border-emerald-200 px-2 py-0.5 rounded-md font-black shrink-0">
                          기존 DB 자동 비교 · 업서트 미리보기
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 mt-0.5">
                        유지{' '}
                        <strong>
                          {autoDiffReport.matchedUnitCount}단원 · {autoDiffReport.existingItemCount}문항
                        </strong>{' '}
                        / 신규 추가{' '}
                        <strong className="text-emerald-700">
                          +{autoDiffReport.newUnitCount}단원 · +{autoDiffReport.newItemCount}문항
                        </strong>
                        {autoDiffReport.orphanExistingItemCount > 0 && (
                          <span className="text-slate-500">
                            {' '}
                            · 원천 미포함 기존 {autoDiffReport.orphanExistingItemCount}문항 보존
                          </span>
                        )}
                      </p>
                      <label className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-800 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={cascadeFullPublished}
                          onChange={(e) => setCascadeFullPublished(e.target.checked)}
                          className="rounded border-emerald-400 text-emerald-600 focus:ring-emerald-500"
                        />
                        <span>연결된 &apos;DB 통째로(full)&apos; 실전 교재 · 학생 분석창도 함께 자동 업서트</span>
                      </label>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setUpsertTargetBookId('__NEW__')}
                      className="px-3 py-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 rounded-xl text-xs font-black cursor-pointer"
                    >
                      새로 만들기
                    </button>
                    <button
                      type="button"
                      onClick={handleAutoUpsertTextbook}
                      disabled={
                        isExtracting ||
                        (autoDiffReport.newUnitCount === 0 && autoDiffReport.newItemCount === 0)
                      }
                      className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-black shadow-sm flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                    >
                      {isExtracting ? <Loader2 size={14} className="animate-spin" /> : <GitBranch size={14} />}
                      <span>
                        {autoDiffReport.newUnitCount === 0 && autoDiffReport.newItemCount === 0
                          ? '변경사항 없음'
                          : '추가분 업서트 반영'}
                      </span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="bg-gradient-to-r from-indigo-50 to-purple-50 border border-indigo-200 rounded-2xl p-4 flex items-center justify-between gap-3 flex-wrap">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-600 to-purple-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                      <FolderTree size={20} />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-black text-slate-900 text-sm truncate">
                          {autoBookName || autoAnalysis.suggestedBookName}
                        </span>
                        <span className="text-[10px] bg-emerald-100 text-emerald-700 px-2 py-0.5 rounded-md font-black shrink-0">
                          생성 대기 미리보기
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 mt-0.5">
                        감지 깊이 <strong>{autoAnalysis.detectedMaxDepth}겹</strong> · 총{' '}
                        <strong>{autoAnalysis.totalUnitCount}개 단원</strong> ·{' '}
                        <strong className="text-indigo-600">{autoAnalysis.totalItemCount}문항</strong>이 새 교재 DB로 생성됩니다.
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleAutoCreateTextbook}
                    disabled={isExtracting || autoAnalysis.totalItemCount === 0}
                    className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black shadow-sm flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                  >
                    {isExtracting ? <Loader2 size={14} className="animate-spin" /> : <Wand2 size={14} />}
                    <span>확정 생성하기</span>
                  </button>
                </div>
              )}

              <div className="flex-1 overflow-y-auto max-h-[500px] pr-1 scrollbar-thin">
                {renderAutoDraftPreview(autoAnalysis.units)}
              </div>
            </div>
          ) : (
            /* ── 분기 B: 저장된 교재 DB 목록 & N단계 빌더 ── */
            <>
              {loadingTextbooks ? (
                <div className="py-24 text-center space-y-3">
                  <Loader2 size={30} className="animate-spin text-indigo-600 mx-auto" />
                  <p className="text-xs text-slate-400 font-bold">교재 DB 목록을 불러오는 중...</p>
                </div>
              ) : textbooks.length === 0 ? (
                <div className="bg-indigo-50/50 border border-dashed border-indigo-200 rounded-2xl p-8 text-center space-y-3">
                  <BookOpen size={36} className="mx-auto text-indigo-400" />
                  <p className="text-sm font-black text-indigo-900">{selectedGrade}에 등록된 교재 DB가 없습니다.</p>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    좌측 원천 폴더를 체크해 <strong>자동으로 교재 DB를 생성</strong>하거나, 우측 상단의{' '}
                    <strong>[+ 수동 새 교재]</strong> 버튼으로 직접 만들 수 있습니다.
                  </p>
                </div>
              ) : (
                <div className="bg-gradient-to-r from-slate-50 to-indigo-50/40 border border-slate-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center font-black shadow-xs shrink-0">
                      <BookOpen size={20} />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <select
                          value={selectedTextbookId || ''}
                          onChange={(e) => {
                            const nextId = e.target.value;
                            setSelectedTextbookId(nextId);
                            const nextBook = textbooks.find((t) => t.id === nextId);
                            if (nextBook) {
                              const units = normalizeTextbookUnits(nextBook);
                              if (units.length > 0) {
                                const firstLeaf = units[0].children?.length ? units[0].children[0] : units[0];
                                setActiveTargetUnitId(firstLeaf.id);
                              } else {
                                setActiveTargetUnitId(null);
                              }
                            }
                          }}
                          className="bg-white border border-slate-200 px-3 py-1 rounded-xl text-sm font-black text-slate-800 focus:outline-none cursor-pointer max-w-[280px] truncate shadow-2xs"
                        >
                          {textbooks.map((tb) => (
                            <option key={tb.id} value={tb.id}>
                              {tb.name}
                            </option>
                          ))}
                        </select>
                        <span
                          className={`text-[10px] px-2 py-0.5 rounded-md font-extrabold shrink-0 ${
                            currentTextbook?.build_mode === 'auto'
                              ? 'bg-emerald-100 text-emerald-700'
                              : 'bg-indigo-100 text-indigo-700'
                          }`}
                        >
                          {currentTextbook?.build_mode === 'auto' ? '⚡ 자동 생성됨' : '🛠 수동 편집'}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 font-medium mt-1">
                        총 <strong>{currentUnits.length}개</strong> 대단원 · 최대{' '}
                        <strong>{currentTextbook?.max_depth || 2}단계</strong> 계층 · 총{' '}
                        <strong className="text-indigo-600">{currentTextbookItems.length}문항</strong> 수록됨
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setIsBatchOutlineOpen(true)}
                      className="px-2.5 py-1.5 bg-white hover:bg-slate-100 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 flex items-center gap-1 shadow-2xs transition-colors cursor-pointer"
                      title="목차 텍스트 일괄 붙여넣기"
                    >
                      <ListPlus size={13} className="text-purple-600" />
                      <span>목차 일괄생성</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (!currentTextbook) return;
                        setBookModalMode('edit');
                        setBookModalName(currentTextbook.name);
                        setBookModalGrade(currentTextbook.grade);
                        setBookModalDesc(currentTextbook.description || '');
                        setIsBookModalOpen(true);
                      }}
                      className="p-1.5 bg-white hover:bg-slate-100 border border-slate-200 rounded-xl text-slate-600 shadow-2xs transition-colors cursor-pointer"
                      title="교재명 및 정보 수정"
                    >
                      <Edit3 size={13} />
                    </button>
                    <button
                      type="button"
                      onClick={handleDeleteTextbook}
                      className="p-1.5 bg-white hover:bg-rose-50 border border-slate-200 rounded-xl text-slate-400 hover:text-rose-600 shadow-2xs transition-colors cursor-pointer"
                      title="교재 삭제"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              )}

              {currentTextbook && (
                <div className="flex-1 overflow-y-auto max-h-[520px] space-y-3 pr-1 scrollbar-thin">
                  {currentUnits.length === 0 ? (
                    <div className="py-16 text-center text-xs text-slate-400 space-y-3">
                      <Layers size={30} className="mx-auto opacity-30" />
                      <p>등록된 단원이 없습니다.</p>
                      <button
                        type="button"
                        onClick={() => {
                          setUnitModalMode('create');
                          setUnitModalName('');
                          setUnitModalParentId(null);
                          setUnitModalTargetId(null);
                          setUnitModalDepthLabel('대');
                          setIsUnitModalOpen(true);
                        }}
                        className="px-4 py-2 bg-indigo-50 text-indigo-600 border border-indigo-200 rounded-xl font-black text-xs hover:bg-indigo-100 transition-colors cursor-pointer"
                      >
                        + 첫 번째 대단원 추가하기
                      </button>
                    </div>
                  ) : (
                    renderSavedUnitTree(currentUnits)
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setUnitModalMode('create');
                      setUnitModalName('');
                      setUnitModalParentId(null);
                      setUnitModalTargetId(null);
                      setUnitModalDepthLabel('대');
                      setIsUnitModalOpen(true);
                    }}
                    className="w-full py-3 bg-white hover:bg-slate-50 border-2 border-dashed border-slate-300 hover:border-indigo-400 text-slate-600 hover:text-indigo-600 rounded-2xl font-black text-xs transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Plus size={15} />
                    <span>+ 새 대단원 추가하기</span>
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* ── 교재 생성 / 수정 모달 ── */}
      {isBookModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-6 md:p-8 max-w-lg w-full shadow-2xl space-y-5 animate-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-lg font-black text-slate-800 flex items-center gap-2">
                <BookOpen size={20} className="text-indigo-600" />
                <span>{bookModalMode === 'create' ? '수동 새 교재 등록' : '교재 정보 수정'}</span>
              </h3>
              <button
                type="button"
                onClick={() => setIsBookModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 font-bold text-lg cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label className="text-xs font-black text-slate-700 mb-1 block">
                  교재명 <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  placeholder="예: [고1] 2026 내신대비 마스터 공통수학1"
                  value={bookModalName}
                  onChange={(e) => setBookModalName(e.target.value)}
                  className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:border-indigo-600"
                />
              </div>

              <div>
                <label className="text-xs font-black text-slate-700 mb-1 block">
                  대상 학년 <span className="text-rose-500">*</span>
                </label>
                <select
                  value={bookModalGrade}
                  onChange={(e) => setBookModalGrade(e.target.value)}
                  className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:border-indigo-600 bg-white cursor-pointer"
                >
                  {GRADES.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs font-black text-slate-700 mb-1 block">교재 설명 / 부제 (선택)</label>
                <textarea
                  rows={3}
                  placeholder="예: 1학기 중간고사 대비 완성형 단원별 교재"
                  value={bookModalDesc}
                  onChange={(e) => setBookModalDesc(e.target.value)}
                  className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:border-indigo-600 resize-none"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setIsBookModalOpen(false)}
                className="px-4 py-2.5 border border-slate-200 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                취소
              </button>
              <button
                type="button"
                onClick={handleSaveBookModal}
                disabled={actionLoading}
                className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black transition-colors shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {actionLoading && <Loader2 size={14} className="animate-spin" />}
                <span>{bookModalMode === 'create' ? '교재 생성하기' : '수정 완료'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── 범용 단원 추가/수정 모달 ── */}
      {isUnitModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-6 max-w-md w-full shadow-2xl space-y-4 animate-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-black text-slate-800">
                {unitModalMode === 'create' ? `새 [${unitModalDepthLabel}] 단원 추가` : `[${unitModalDepthLabel}] 단원명 수정`}
              </h3>
              <button
                type="button"
                onClick={() => setIsUnitModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div>
              <label className="text-xs font-black text-slate-700 mb-1 block">단원명</label>
              <input
                type="text"
                placeholder="예: 01 다항식의 연산"
                value={unitModalName}
                onChange={(e) => setUnitModalName(e.target.value)}
                className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:border-indigo-600"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setIsUnitModalOpen(false)}
                className="px-4 py-2 border border-slate-200 rounded-xl text-xs font-bold text-slate-600 cursor-pointer"
              >
                취소
              </button>
              <button
                type="button"
                onClick={handleSaveUnitModal}
                disabled={actionLoading}
                className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black shadow-xs flex items-center gap-1 cursor-pointer"
              >
                {actionLoading && <Loader2 size={13} className="animate-spin" />}
                <span>저장</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── 텍스트 목차 일괄 생성 모달 ── */}
      {isBatchOutlineOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-6 md:p-8 max-w-xl w-full shadow-2xl space-y-4 animate-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-black text-slate-800 flex items-center gap-2">
                  <ListPlus size={18} className="text-purple-600" />
                  <span>목차 텍스트 일괄 붙여넣기 생성</span>
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  한글(HWP)이나 엑셀의 목차 텍스트를 복사해 붙여넣으면 대단원과 하위 단원을 한번에 생성합니다.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsBatchOutlineOpen(false)}
                className="text-slate-400 hover:text-slate-700 font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-2">
              <div className="text-[11px] bg-slate-50 border border-slate-200 p-3 rounded-xl text-slate-600 space-y-1 font-mono">
                <div className="font-bold text-slate-700">💡 입력 예시:</div>
                <div>Ⅰ. 유리수와 순환소수</div>
                <div>  - 01. 유리수와 소수</div>
                <div>  - 02. 순환소수의 분수 표현</div>
                <div>Ⅱ. 식의 계산</div>
                <div>  - 01. 지수법칙</div>
              </div>

              <textarea
                rows={10}
                placeholder="목차 텍스트를 이곳에 붙여넣으세요..."
                value={batchOutlineText}
                onChange={(e) => setBatchOutlineText(e.target.value)}
                className="w-full p-3.5 border border-slate-200 rounded-xl text-xs font-mono text-slate-800 focus:outline-none focus:border-indigo-600 resize-none"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setIsBatchOutlineOpen(false)}
                className="px-4 py-2 border border-slate-200 rounded-xl text-xs font-bold text-slate-600 cursor-pointer"
              >
                취소
              </button>
              <button
                type="button"
                onClick={handleParseAndApplyOutline}
                disabled={actionLoading || !batchOutlineText.trim()}
                className="px-5 py-2.5 bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 text-white rounded-xl text-xs font-black shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
              >
                {actionLoading && <Loader2 size={14} className="animate-spin" />}
                <span>목차 자동 생성하기 ➔</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── 문항 미리보기 모달 ── */}
      {previewFileId && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-[#0f172a] border border-white/10 rounded-[32px] w-full max-w-4xl h-[85vh] flex flex-col shadow-3xl overflow-hidden">
            <div className="p-4 border-b border-white/10 flex items-center justify-between bg-white/5">
              <span className="text-sm font-black text-white flex items-center gap-2">
                <Eye size={16} className="text-indigo-400" />
                <span>문항 미리보기</span>
              </span>
              <button
                onClick={() => {
                  setPreviewFileId(null);
                  setPreviewHtml(null);
                }}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-rose-500 text-slate-300 hover:text-white flex items-center justify-center font-bold transition-colors cursor-pointer"
              >
                ✕
              </button>
            </div>
            <div className="flex-1 bg-white p-4 overflow-hidden relative">
              {previewLoading && (
                <div className="absolute inset-0 flex items-center justify-center bg-white/80 z-10">
                  <Loader2 size={36} className="animate-spin text-indigo-600" />
                </div>
              )}
              {previewHtml && <iframe srcDoc={previewHtml} className="w-full h-full border-0 rounded-2xl" title="Preview" />}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
