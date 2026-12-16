'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { 
  Users, UserPlus, Search, ExternalLink, Trash2, GraduationCap, FolderLock, 
  Loader2 as LoaderIcon, Copy, Check, Lock, Unlock, Settings2, X, CheckSquare, Square, KeyRound,
  ChevronRight, ChevronDown, Folder, FolderOpen, MinusSquare, Sparkles, ArrowRight,
  Edit2, CheckCircle2, AlertCircle, RefreshCw, BarChart3
} from 'lucide-react';
import StudentPerformanceModal from './StudentPerformanceModal';

interface Student {
  id: string;
  name: string;
  grade: string;
  drive_folder_id?: string;
  is_unlocked: boolean;
  unlocked_folders?: string[];
  password?: string;
}

interface FolderNode {
  drive_id: string;
  parent_id: string | null;
  name: string;
  children: FolderNode[];
}

// 학년 승급 계산 헬퍼 (접미사 유지 지원: 예 '고1-A' -> '고2-A')
const PROMOTE_MAP: Record<string, string> = {
  '중1': '중2',
  '중2': '중3',
  '중3': '고1',
  '고1': '고2',
  '고2': '고3',
};

function getPromotedGradeClient(currentGrade: string, high3Action: 'graduated' | 'keep' = 'keep'): string | null {
  const trimmed = (currentGrade || '').trim();
  const match = trimmed.match(/^(중1|중2|중3|고1|고2|고3)(.*)$/);
  if (!match) return null;

  const base = match[1];
  const suffix = match[2] || '';

  if (base === '고3') {
    if (high3Action === 'graduated') return `졸업${suffix}`;
    return `고3${suffix}`;
  }

  const nextBase = PROMOTE_MAP[base];
  if (!nextBase) return null;
  return `${nextBase}${suffix}`;
}

function buildFolderTree(items: any[], grade: string): FolderNode[] {
  // 🌟 쌍둥이 폴더 및 그 하위 자식 노드 프론트 방어 필터
  const twinIds = new Set<string>();
  items.forEach(item => {
    if (item.name && item.name.includes('쌍둥이')) {
      twinIds.add(item.drive_id);
    }
  });

  let added = true;
  while (added) {
    added = false;
    items.forEach(item => {
      if (item.parent_id && twinIds.has(item.parent_id) && !twinIds.has(item.drive_id)) {
        twinIds.add(item.drive_id);
        added = true;
      }
    });
  }

  const cleanItems = items.filter(item => !twinIds.has(item.drive_id));

  const nodeMap = new Map<string, FolderNode>();
  cleanItems.forEach(item => {
    nodeMap.set(item.drive_id, {
      drive_id: item.drive_id,
      parent_id: item.parent_id,
      name: item.name,
      children: []
    });
  });

  const gradeNodeIds = new Set<string>();
  cleanItems.forEach(item => {
    if (item.name && item.name.trim() === grade.trim()) {
      gradeNodeIds.add(item.drive_id);
    }
  });

  const roots: FolderNode[] = [];

  nodeMap.forEach(node => {
    if (gradeNodeIds.has(node.drive_id)) return;
    if (node.parent_id && nodeMap.has(node.parent_id) && !gradeNodeIds.has(node.parent_id)) {
      nodeMap.get(node.parent_id)!.children.push(node);
    } else if (!node.parent_id || gradeNodeIds.has(node.parent_id)) {
      roots.push(node);
    } else {
      // 🌟 부모가 삭제/제외되어 없는 고아 노드는 최상단 루트로 승급시키지 않고 안전 무시
    }
  });

  const sortNodes = (nodes: FolderNode[]) => {
    nodes.sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }));
    nodes.forEach(n => sortNodes(n.children));
  };
  sortNodes(roots);

  return roots;
}

function getAllDescendantIds(node: FolderNode): string[] {
  const ids: string[] = [node.drive_id];
  node.children.forEach(child => {
    ids.push(...getAllDescendantIds(child));
  });
  return ids;
}

function getFolderPath(nodeId: string, nodes: FolderNode[], currentPath: string[] = []): string[] | null {
  for (const node of nodes) {
    if (node.drive_id === nodeId) {
      return [...currentPath, node.name];
    }
    if (node.children && node.children.length > 0) {
      const found = getFolderPath(nodeId, node.children, [...currentPath, node.name]);
      if (found) return found;
    }
  }
  return null;
}

export default function StudentManagerMain({
  onOpenStudentAnalytics,
}: {
  onOpenStudentAnalytics?: (studentId: string) => void;
} = {}) {
  const [students, setStudents] = useState<Student[]>([]);
  const [name, setName] = useState('');
  const [grade, setGrade] = useState('');
  const [loading, setLoading] = useState(false);
  const [fetching, setFetching] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  
  const [selectedGradeFilter, setSelectedGradeFilter] = useState('전체');
  const gradeButtons = ['전체', '중1', '중2', '중3', '고1', '고2', '고3'];

  const [copiedId, setCopiedId] = useState<string | null>(null);

  // 회차 및 폴더 권한 모달 상태
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedStudent, setSelectedStudent] = useState<Student | null>(null);
  const [libraryItems, setLibraryItems] = useState<any[]>([]);
  const [modalLibraryGrade, setModalLibraryGrade] = useState<string>('중3');
  const [modalAutoCheckSubfolders, setModalAutoCheckSubfolders] = useState<boolean>(true);
  const [expandedNodes, setExpandedNodes] = useState<Set<string>>(new Set());
  const [modalLoading, setModalLoading] = useState(false);

  // 비번 모달 상태
  const [pwdStudent, setPwdStudent] = useState<Student | null>(null);
  const [newPwd, setNewPwd] = useState('');
  const [pwdSaving, setPwdSaving] = useState(false);

  // 🌟 누적 성적 및 추이 리포트 모달 상태
  const [performanceStudent, setPerformanceStudent] = useState<Student | null>(null);

  // ----------------------------------------------------
  // 🌟 [신규 기능] 1. 선택 모드 & 선택 학생 학년 변경 상태
  // ----------------------------------------------------
  const [isSelectMode, setIsSelectMode] = useState(false);
  const [selectedStudentIds, setSelectedStudentIds] = useState<Set<string>>(new Set());
  const [isTargetGradeModalOpen, setIsTargetGradeModalOpen] = useState(false);
  const [targetGradeValue, setTargetGradeValue] = useState('');
  const [targetResetFolders, setTargetResetFolders] = useState(true);
  const [targetRenameDrive, setTargetRenameDrive] = useState(true);
  const [targetSaving, setTargetSaving] = useState(false);

  // ----------------------------------------------------
  // 🌟 [오라버니 요청] 일괄 폴더 권한 관리 모달 상태 및 핸들러 (폴더 중심 다중 선택 + 하위 자동체크 + Diff 기반 안전 저장)
  const [isBatchFolderModalOpen, setIsBatchFolderModalOpen] = useState(false);
  const [selectedBatchFolderIds, setSelectedBatchFolderIds] = useState<Set<string>>(new Set());
  const [primaryBatchFolder, setPrimaryBatchFolder] = useState<FolderNode | null>(null);
  const [batchAutoCheckSubfolders, setBatchAutoCheckSubfolders] = useState<boolean>(true);
  const [pendingBatchStudentIds, setPendingBatchStudentIds] = useState<Set<string>>(new Set());
  
  const [batchLibraryGrade, setBatchLibraryGrade] = useState<string>('고2');
  const [batchTreeRoots, setBatchTreeRoots] = useState<FolderNode[]>([]);
  const [batchExpandedNodes, setBatchExpandedNodes] = useState<Set<string>>(new Set());
  const [batchLoading, setBatchLoading] = useState<boolean>(false);
  const [batchSaving, setBatchSaving] = useState<boolean>(false);
  const [batchToastMsg, setBatchToastMsg] = useState<string | null>(null);

  // 우측 학생 필터 및 검색
  const [batchStudentGradeFilter, setBatchStudentGradeFilter] = useState<string>('ALL');
  const [batchStudentSearch, setBatchStudentSearch] = useState<string>('');

  // 특정 폴더의 현재 권한 보유 학생 수 계산 헬퍼
  const getFolderStudentCount = (folderId: string) => {
    return students.filter(s => (s.unlocked_folders || []).includes(folderId)).length;
  };

  // 일괄 모달용 라이브러리 폴더 트리 불러오기
  const fetchBatchLibraryTree = async (targetGrade: string) => {
    setBatchLoading(true);
    try {
      const res = await fetch(`/api/drive/library?grade=${encodeURIComponent(targetGrade)}`);
      const data = await res.json();
      const folders = (data.items || []).filter((item: any) => item.type === 'folder');
      const roots = buildFolderTree(folders, targetGrade);
      setBatchTreeRoots(roots);

      // 기본적으로 1~2단계 펼쳐두기
      const defaultExpanded = new Set<string>();
      roots.forEach(r => {
        defaultExpanded.add(r.drive_id);
        (r.children || []).forEach(c => defaultExpanded.add(c.drive_id));
      });
      setBatchExpandedNodes(defaultExpanded);
      setSelectedBatchFolderIds(new Set());
      setPrimaryBatchFolder(null);
      setPendingBatchStudentIds(new Set());
    } catch (err) {
      console.error('Failed to load batch library tree:', err);
    } finally {
      setBatchLoading(false);
    }
  };

  // 일괄 모달 열기 핸들러
  const openBatchFolderModal = () => {
    const initialGrade = (selectedGradeFilter && selectedGradeFilter !== '전체') ? selectedGradeFilter : '고2';
    setBatchLibraryGrade(initialGrade);
    setBatchStudentGradeFilter(initialGrade);
    setBatchStudentSearch('');
    setSelectedBatchFolderIds(new Set());
    setPrimaryBatchFolder(null);
    setPendingBatchStudentIds(new Set()); // 자동 전체선택 없이 빈 상태로 시작!
    setIsBatchFolderModalOpen(true);
    fetchBatchLibraryTree(initialGrade);
  };

  // 일괄 모달 내 트리 노드 펼침 토글
  const toggleBatchExpand = (nodeId: string) => {
    setBatchExpandedNodes(prev => {
      const next = new Set(prev);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      return next;
    });
  };

  // 일괄 모달 내 폴더 체크/해제 (하위 폴더 자동 체크 ON/OFF 지원)
  const toggleBatchFolderSelection = (node: FolderNode) => {
    const targetIds = batchAutoCheckSubfolders ? getAllDescendantIds(node) : [node.drive_id];
    const allChecked = targetIds.every(id => selectedBatchFolderIds.has(id));

    setSelectedBatchFolderIds(prev => {
      const next = new Set(prev);
      if (allChecked) {
        targetIds.forEach(id => next.delete(id));
      } else {
        targetIds.forEach(id => next.add(id));
      }
      return next;
    });

    if (!allChecked) {
      setPrimaryBatchFolder(node);
    } else if (primaryBatchFolder?.drive_id === node.drive_id) {
      setPrimaryBatchFolder(null);
    }
  };

  const targetBatchFolderIds = useMemo(() => {
    return Array.from(selectedBatchFolderIds);
  }, [selectedBatchFolderIds]);

  const getStudentBatchOwnership = (st: Student) => {
    const total = targetBatchFolderIds.length;
    if (total === 0) {
      return { ownedCount: 0, total: 0, missingCount: 0, isFullOwned: false, isPartialOwned: false };
    }
    const unlockedSet = new Set(st.unlocked_folders || []);
    const ownedCount = targetBatchFolderIds.filter(id => unlockedSet.has(id)).length;
    const missingCount = total - ownedCount;
    return {
      ownedCount,
      total,
      missingCount,
      isFullOwned: ownedCount === total,
      isPartialOwned: ownedCount > 0 && ownedCount < total,
    };
  };

  // 일괄 모달 내 학생 필터링
  const batchFilteredStudents = useMemo(() => {
    return students.filter(s => {
      const matchesGrade = batchStudentGradeFilter === 'ALL' || s.grade.startsWith(batchStudentGradeFilter);
      const matchesSearch = !batchStudentSearch.trim() || 
        s.name.toLowerCase().includes(batchStudentSearch.toLowerCase()) ||
        s.grade.toLowerCase().includes(batchStudentSearch.toLowerCase());
      return matchesGrade && matchesSearch;
    });
  }, [students, batchStudentGradeFilter, batchStudentSearch]);

  const batchFullOwnedCountInFilter = useMemo(() => {
    if (targetBatchFolderIds.length === 0) return 0;
    return batchFilteredStudents.filter(s => getStudentBatchOwnership(s).isFullOwned).length;
  }, [batchFilteredStudents, targetBatchFolderIds]);

  const batchPartialOwnedCountInFilter = useMemo(() => {
    if (targetBatchFolderIds.length === 0) return 0;
    return batchFilteredStudents.filter(s => getStudentBatchOwnership(s).isPartialOwned).length;
  }, [batchFilteredStudents, targetBatchFolderIds]);

  // 🌟 Diff 감지: 현재 선택된 대상 폴더들에 대해 신규(또는 부족분) 권한 부여 대기 중인 학생들
  const newlyGrantedStudents = useMemo(() => {
    if (targetBatchFolderIds.length === 0) return [];
    return students.filter(s => {
      if (!pendingBatchStudentIds.has(s.id)) return false;
      const unlockedSet = new Set(s.unlocked_folders || []);
      return targetBatchFolderIds.some(fid => !unlockedSet.has(fid));
    });
  }, [students, pendingBatchStudentIds, targetBatchFolderIds]);

  // 현재 필터된 학생 중 선택 폴더 일부 또는 전체가 없는 학생들 (미보유자 일괄 부여 버튼용)
  const unassignedStudentsInFilter = useMemo(() => {
    if (targetBatchFolderIds.length === 0) return [];
    return batchFilteredStudents.filter(st => {
      const { isFullOwned } = getStudentBatchOwnership(st);
      const isPending = pendingBatchStudentIds.has(st.id);
      return !isFullOwned && !isPending;
    });
  }, [batchFilteredStudents, targetBatchFolderIds, pendingBatchStudentIds]);

  // 미보유자 전체 부여 핸들러
  const handleGrantAllUnassigned = () => {
    if (targetBatchFolderIds.length === 0) return;
    setPendingBatchStudentIds(prev => {
      const next = new Set(prev);
      batchFilteredStudents.forEach(st => {
        const { isFullOwned } = getStudentBatchOwnership(st);
        if (!isFullOwned) {
          next.add(st.id);
        }
      });
      return next;
    });
  };

  // 일괄 권한 최종 저장 핸들러 (Diff 기반 안전 저장: 변경된 학생만 PATCH 호출 및 기존 폴더 유지)
  const handleApplyBatchFolderPermissions = async () => {
    if (targetBatchFolderIds.length === 0) {
      alert('대상 라이브러리 폴더를 최소 1개 이상 선택해주세요.');
      return;
    }
    if (newlyGrantedStudents.length === 0) {
      alert('신규로 권한을 부여할 학생이 선택되지 않았습니다.');
      return;
    }

    setBatchSaving(true);
    try {
      const targetStudentIds = newlyGrantedStudents.map(s => s.id);

      const res = await fetch('/api/drive/library', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          studentIds: targetStudentIds,
          unlockedFolders: targetBatchFolderIds,
          mode: 'ADD', // diff 기반 안전 추가 (기존 unlocked_folders 절대 보존)
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || '일괄 권한 저장에 실패했습니다.');
      }

      // 프론트엔드 상태 실시간 업데이트 (변경된 학생만 갱신)
      const targetSet = new Set(targetStudentIds);
      setStudents(prev => prev.map(s => {
        if (targetSet.has(s.id)) {
          const currentList = Array.isArray(s.unlocked_folders) ? s.unlocked_folders : [];
          const merged = Array.from(new Set([...currentList, ...targetBatchFolderIds]));
          return { ...s, unlocked_folders: merged };
        }
        return s;
      }));

      setIsBatchFolderModalOpen(false);
      setPendingBatchStudentIds(new Set());
      setSelectedBatchFolderIds(new Set());
      setPrimaryBatchFolder(null);

      const studentNames = newlyGrantedStudents.map(s => s.name);
      const nameSummary = studentNames.length <= 3 
        ? studentNames.join(', ') 
        : `${studentNames.slice(0, 3).join(', ')} 외 ${studentNames.length - 3}명`;
      const folderLabel = primaryBatchFolder
        ? (targetBatchFolderIds.length > 1
            ? `${primaryBatchFolder.name} 등 ${targetBatchFolderIds.length}개 폴더`
            : primaryBatchFolder.name)
        : `${targetBatchFolderIds.length}개 폴더`;

      const msg = `🎉 [${folderLabel}] 권한이 ${nameSummary} (${targetStudentIds.length}명)에게 안전하게 DB 반영되었습니다!`;
      setBatchToastMsg(msg);
      setTimeout(() => setBatchToastMsg(null), 4000);
    } catch (err: any) {
      console.error('일괄 권한 저장 오류:', err);
      alert(err.message || '일괄 권한 저장 중 오류가 발생했습니다.');
    } finally {
      setBatchSaving(false);
    }
  };

  // 일괄 모달용 계층형 트리 렌더러 (체크박스 다중 선택 + 하위 자동체크 지원)
  const renderBatchTreeNode = (node: FolderNode, depth: number = 0) => {
    const isExpanded = batchExpandedNodes.has(node.drive_id);
    const hasChildren = node.children.length > 0;
    const subIds = getAllDescendantIds(node);
    const selfChecked = selectedBatchFolderIds.has(node.drive_id);
    const checkedSubCount = subIds.filter(id => selectedBatchFolderIds.has(id)).length;
    const isAllChecked = checkedSubCount === subIds.length && subIds.length > 0;
    const isPartialChecked = checkedSubCount > 0 && !isAllChecked;
    const studentCount = getFolderStudentCount(node.drive_id);

    return (
      <div key={node.drive_id} className="w-full">
        <div 
          onClick={() => toggleBatchFolderSelection(node)}
          className={`flex items-center gap-2 px-3 py-2 rounded-xl transition-all select-none border cursor-pointer ${
            isAllChecked
              ? 'bg-violet-600 text-white border-violet-600 shadow-md ring-2 ring-violet-300/70'
              : selfChecked
              ? 'bg-violet-100 text-violet-950 border-violet-400 shadow-xs'
              : isPartialChecked
              ? 'bg-violet-50/70 border-violet-200 text-slate-800'
              : depth === 0
              ? 'bg-slate-50 border-slate-200 hover:border-slate-300 hover:bg-slate-100/70 text-slate-800'
              : 'bg-white hover:bg-slate-50 border-slate-100 hover:border-slate-200 text-slate-700'
          }`}
        >
          {hasChildren ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                toggleBatchExpand(node.drive_id);
              }}
              className={`p-1 rounded-lg transition-all shrink-0 cursor-pointer ${
                isAllChecked
                  ? 'text-white/80 hover:text-white hover:bg-white/20'
                  : 'text-slate-400 hover:text-slate-700 hover:bg-slate-200/60'
              }`}
            >
              {isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
            </button>
          ) : (
            <div className="w-5 shrink-0" />
          )}

          <div className="flex items-center gap-2 flex-1 min-w-0">
            {isAllChecked ? (
              <CheckSquare size={18} className="text-white shrink-0" />
            ) : selfChecked ? (
              <CheckSquare size={18} className="text-violet-600 shrink-0" />
            ) : isPartialChecked ? (
              <MinusSquare size={18} className="text-violet-500 shrink-0" />
            ) : (
              <Square size={18} className="text-slate-300 shrink-0" />
            )}

            {hasChildren ? (
              isExpanded ? (
                <FolderOpen size={17} className={isAllChecked ? 'text-white shrink-0' : 'text-amber-500 shrink-0'} />
              ) : (
                <Folder size={17} className={isAllChecked ? 'text-white shrink-0' : 'text-amber-500 shrink-0'} />
              )
            ) : (
              <Folder size={15} className={isAllChecked ? 'text-white/80 shrink-0' : 'text-slate-400 shrink-0'} />
            )}

            <span 
              className={`truncate text-xs ${
                isAllChecked 
                  ? 'font-black text-white' 
                  : depth === 0 
                  ? 'font-black text-slate-800' 
                  : depth === 1 
                  ? 'font-bold text-slate-700' 
                  : 'font-semibold text-slate-600'
              }`}
            >
              {node.name}
            </span>
          </div>

          <div className="flex items-center gap-1.5 ml-auto shrink-0">
            {selfChecked && isPartialChecked && (
              <span className="text-[10px] font-black px-1.5 py-0.5 rounded-md bg-violet-600 text-white">
                이 폴더만
              </span>
            )}
            {studentCount > 0 && (
              <span className={`text-[10px] font-extrabold px-1.5 py-0.5 rounded-md ${
                isAllChecked 
                  ? 'bg-white/20 text-white border border-white/20' 
                  : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
              }`}>
                {studentCount}명 보유
              </span>
            )}
            {hasChildren && (
              <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${
                isAllChecked 
                  ? 'bg-white/20 text-white' 
                  : 'bg-slate-100 text-slate-500 border border-slate-200'
              }`}>
                하위 {node.children.length}
              </span>
            )}
          </div>
        </div>

        {hasChildren && isExpanded && (
          <div className="pl-3.5 ml-2.5 border-l-2 border-slate-200/80 mt-1 space-y-1">
            {node.children.map(child => renderBatchTreeNode(child, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  // 🌟 [신규 기능] 2. 전체 1학년 일괄 진급 모달 상태
  // ----------------------------------------------------
  const [isPromoteModalOpen, setIsPromoteModalOpen] = useState(false);
  const [promoteHigh3Action, setPromoteHigh3Action] = useState<'keep' | 'graduated'>('keep');
  const [promoteResetFolders, setPromoteResetFolders] = useState(true);
  const [promoteRenameDrive, setPromoteRenameDrive] = useState(true);
  const [promoteSaving, setPromoteSaving] = useState(false);

  // ----------------------------------------------------
  // 🌟 [신규 기능] 3. 개별 학생 빠른 학년 변경 상태
  // ----------------------------------------------------
  const [quickGradeStudent, setQuickGradeStudent] = useState<Student | null>(null);
  const [quickGradeValue, setQuickGradeValue] = useState('');
  const [quickResetFolders, setQuickResetFolders] = useState(true);
  const [quickRenameDrive, setQuickRenameDrive] = useState(true);
  const [quickGradeSaving, setQuickGradeSaving] = useState(false);

  const handleCopyLink = (studentId: string) => {
    const origin = window.location.origin;
    const studentUrl = `${origin}/student/${studentId}`;
    
    navigator.clipboard.writeText(studentUrl).then(() => {
      setCopiedId(studentId);
      setTimeout(() => setCopiedId(null), 2000);
    });
  };

  const fetchStudents = async (retryCount = 0) => {
    try {
      setFetching(true);
      const res = await fetch('/api/drive/students');
      
      if (res.status === 401) {
        alert('⚠️ 로그인 세션이 만료되었습니다. 다시 로그인해 주세요!');
        window.location.href = '/';
        return;
      }

      if (!res.ok) {
        throw new Error(`학생 목록 응답 오류: ${res.status}`);
      }

      const data = await res.json();
      
      if (data.students) {
        setStudents(data.students);
      }
    } catch (err) {
      console.error('목록 로드 실패:', err);
      // 모바일 슬립 복귀 및 네트워크 순단 대비: 최대 2회 자동 재시도
      if (retryCount < 2) {
        setTimeout(() => {
          fetchStudents(retryCount + 1);
        }, 1200);
      }
    } finally {
      setFetching(false);
    }
  };

  useEffect(() => {
    fetchStudents();
  }, []);

  // 비번 없는 학생에게 고유 4자리 자동 배정 (fetchStudents와 분리)
  useEffect(() => {
    if (fetching || students.length === 0) return;
    const noPasswd = students.filter(s => !s.password);
    if (noPasswd.length === 0) return;

    const usedSet = new Set(students.filter(s => s.password && !s.password.startsWith('$2')).map(s => s.password!));
    const genPwd = (): string => {
      let p: string;
      do { p = String(Math.floor(1000 + Math.random() * 9000)); } while (usedSet.has(p));
      usedSet.add(p);
      return p;
    };

    Promise.all(noPasswd.map(async (s) => {
      const pwd = genPwd();
      await fetch('/api/drive/students/password', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ studentId: s.id, password: pwd }),
      });
      return { id: s.id, password: pwd };
    })).then(results => {
      setStudents(prev => prev.map(s => {
        const found = results.find(r => r.id === s.id);
        return found ? { ...s, password: found.password } : s;
      }));
    }).catch(err => console.error('비번 자동배정 실패:', err));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetching]);

  // 비번 변경 저장
  const handleSavePwd = async () => {
    if (!pwdStudent) return;
    const trimmed = newPwd.trim();
    if (!/^\d{4}$/.test(trimmed)) return alert('4자리 숫자만 입력해줘!');
    if (students.some(s => s.id !== pwdStudent.id && s.password === trimmed))
      return alert('이미 다른 학생이 쓰고 있는 번호야. 다른 번호로 바꿔줘!');

    setPwdSaving(true);
    try {
      const res = await fetch('/api/drive/students/password', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ studentId: pwdStudent.id, password: trimmed }),
      });
      if (res.ok) {
        setStudents(prev => prev.map(s => s.id === pwdStudent.id ? { ...s, password: trimmed } : s));
        setPwdStudent(null);
        setNewPwd('');
      } else {
        alert('저장 실패. 다시 시도해줘!');
      }
    } finally {
      setPwdSaving(false);
    }
  };

  // 학생 잠금 토글
  const toggleStudentLock = async (student: Student) => {
    const nextStatus = !student.is_unlocked;
    
    setStudents(prev => prev.map(s => 
      s.id === student.id ? { ...s, is_unlocked: nextStatus } : s
    ));

    try {
      const res = await fetch('/api/drive/students', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          studentId: student.id, 
          isUnlocked: nextStatus 
        }),
      });

      if (!res.ok) throw new Error();
    } catch (err) {
      alert('잠금 상태 변경에 실패했습니다. 다시 시도해주세요.');
      fetchStudents();
    }
  };

  // 폴더 권한 저장 (전체 학년 권한 배열을 OVERWRITE 모드로 안전 저장)
  const saveFolderPermissions = async (folderIds: string[]) => {
    if (!selectedStudent) return;
    setModalLoading(true);

    try {
      const res = await fetch('/api/drive/library', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          studentId: selectedStudent.id, 
          unlockedFolders: folderIds,
          mode: 'OVERWRITE',
        }),
      });

      if (res.ok) {
        setStudents(prev => prev.map(s => 
          s.id === selectedStudent.id ? { ...s, unlocked_folders: folderIds } : s
        ));
        setIsModalOpen(false);
      } else {
        alert('권한 저장에 실패했습니다.');
      }
    } catch (err) {
      alert('권한 저장에 실패했습니다.');
    } finally {
      setModalLoading(false);
    }
  };

  const STANDARD_GRADES = ['중1', '중2', '중3', '고1', '고2', '고3'];

  const resolveBaseGrade = (gradeStr?: string) => {
    const trimmed = (gradeStr || '').trim();
    return STANDARD_GRADES.find(g => trimmed.startsWith(g)) || trimmed || '중3';
  };

  const openLockModal = async (student: Student) => {
    const baseGrade = resolveBaseGrade(student.grade);
    setSelectedStudent(student);
    setModalLibraryGrade(baseGrade);
    setIsModalOpen(true);
    setModalLoading(true);
    try {
      const res = await fetch('/api/drive/library?grade=ALL');
      const data = await res.json();
      
      const folders = (data.items || []).filter((item: any) => item.type === 'folder');
      setLibraryItems(folders);

      const initialRoots = buildFolderTree(
        folders.filter((f: any) => f.grade === baseGrade),
        baseGrade
      );
      const initialExpanded = new Set<string>();
      initialRoots.forEach(r => {
        initialExpanded.add(r.drive_id);
        r.children.forEach(c => initialExpanded.add(c.drive_id));
      });
      setExpandedNodes(initialExpanded);
    } catch (err) {
      console.error(err);
    } finally {
      setModalLoading(false);
    }
  };

  const modalGradeTabs = useMemo(() => {
    const extraGrades = Array.from(
      new Set(libraryItems.map((f: any) => f.grade).filter((g: any) => g && !STANDARD_GRADES.includes(g)))
    );
    return [...STANDARD_GRADES, ...extraGrades];
  }, [libraryItems]);

  const treeRoots = useMemo(() => {
    const gradeFolders = libraryItems.filter((f: any) => f.grade === modalLibraryGrade);
    return buildFolderTree(gradeFolders, modalLibraryGrade);
  }, [libraryItems, modalLibraryGrade]);

  const folderGradeById = useMemo(() => {
    const map = new Map<string, string>();
    libraryItems.forEach((f: any) => {
      if (f.drive_id && f.grade) map.set(f.drive_id, f.grade);
    });
    return map;
  }, [libraryItems]);

  const unlockedCountByGrade = useMemo(() => {
    const counts: Record<string, number> = {};
    (selectedStudent?.unlocked_folders || []).forEach(fid => {
      const g = folderGradeById.get(fid);
      if (g) {
        counts[g] = (counts[g] || 0) + 1;
      }
    });
    return counts;
  }, [selectedStudent?.unlocked_folders, folderGradeById]);

  const handleSelectModalGradeTab = (nextGrade: string) => {
    setModalLibraryGrade(nextGrade);
    const nextRoots = buildFolderTree(
      libraryItems.filter((f: any) => f.grade === nextGrade),
      nextGrade
    );
    setExpandedNodes(prev => {
      const next = new Set(prev);
      nextRoots.forEach(r => {
        next.add(r.drive_id);
        r.children.forEach(c => next.add(c.drive_id));
      });
      return next;
    });
  };

  const allTreeIds = useMemo(() => {
    return treeRoots.flatMap(r => getAllDescendantIds(r));
  }, [treeRoots]);

  const currentTabUnlockedCount = useMemo(() => {
    const current = new Set(selectedStudent?.unlocked_folders || []);
    return allTreeIds.filter(id => current.has(id)).length;
  }, [allTreeIds, selectedStudent?.unlocked_folders]);

  const isAllTreeSelected = useMemo(() => {
    if (allTreeIds.length === 0) return false;
    const current = new Set(selectedStudent?.unlocked_folders || []);
    return allTreeIds.every(id => current.has(id));
  }, [allTreeIds, selectedStudent?.unlocked_folders]);

  const toggleNodeSelection = (node: FolderNode) => {
    if (!selectedStudent) return;
    const currentUnlocked = new Set(selectedStudent.unlocked_folders || []);
    const targetIds = modalAutoCheckSubfolders ? getAllDescendantIds(node) : [node.drive_id];

    const isAllChecked = targetIds.every(id => currentUnlocked.has(id));

    if (isAllChecked) {
      targetIds.forEach(id => currentUnlocked.delete(id));
    } else {
      targetIds.forEach(id => currentUnlocked.add(id));
    }

    setSelectedStudent({
      ...selectedStudent,
      unlocked_folders: Array.from(currentUnlocked)
    });
  };

  const toggleExpand = (driveId: string) => {
    setExpandedNodes(prev => {
      const next = new Set(prev);
      if (next.has(driveId)) next.delete(driveId);
      else next.add(driveId);
      return next;
    });
  };

  // 현재 선택된 학년 탭의 폴더만 전체 선택/해제 (타 학년 기존 권한은 보존)
  const handleToggleSelectAll = () => {
    if (!selectedStudent) return;
    const nextSet = new Set(selectedStudent.unlocked_folders || []);
    if (isAllTreeSelected) {
      allTreeIds.forEach(id => nextSet.delete(id));
    } else {
      allTreeIds.forEach(id => nextSet.add(id));
    }
    setSelectedStudent({ ...selectedStudent, unlocked_folders: Array.from(nextSet) });
  };

  const handleToggleExpandAll = () => {
    const anyExpandedInTab = allTreeIds.some(id => expandedNodes.has(id));
    setExpandedNodes(prev => {
      const next = new Set(prev);
      if (anyExpandedInTab) {
        allTreeIds.forEach(id => next.delete(id));
      } else {
        allTreeIds.forEach(id => next.add(id));
      }
      return next;
    });
  };

  const getNodeCheckState = (node: FolderNode, unlockedList: string[] = []): 'all' | 'some' | 'none' => {
    const set = new Set(unlockedList);
    const subIds = getAllDescendantIds(node);
    const checkedCount = subIds.filter(id => set.has(id)).length;
    if (checkedCount === 0) return 'none';
    if (checkedCount === subIds.length) return 'all';
    return 'some';
  };

  const handleAddStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name || !grade) return;

    setLoading(true);
    try {
      const res = await fetch('/api/drive/students/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, grade }),
      });

      if (res.ok) {
        setName('');
        setGrade('');
        await fetchStudents();
        alert(`✅ ${name} 학생 등록 및 드라이브 생성이 완료되었습니다!`);
      } else {
        const errorData = await res.json();
        alert(`등록 실패: ${errorData.error || '알 수 없는 오류'}`);
      }
    } catch (err) {
      console.error('학생 등록 중 오류:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteStudent = async (student: Student) => {
    const confirmDelete = window.confirm(
      `⚠️ [주의] ${student.name} 학생을 삭제하시겠습니까?\n\n이 작업은 구글 드라이브의 복습 폴더도 휴지통으로 이동됩니다.`
    );

    if (!confirmDelete) return;

    try {
      const res = await fetch('/api/drive/students/delete', {
        method: 'DELETE', 
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          studentId: student.id,           
          folderId: student.drive_folder_id 
        }),
      });

      if (res.ok) {
        alert(`✅ ${student.name} 학생 정보가 삭제되었습니다.`);
        fetchStudents();
      }
    } catch (err) {
      console.error('삭제 중 통신 오류:', err);
    }
  };

  const filteredAndSortedStudents = useMemo(() => {
    return students
      .filter(s => {
        const matchesSearch = s.name.toLowerCase().includes(searchTerm.toLowerCase()) || 
                             s.grade.toLowerCase().includes(searchTerm.toLowerCase());
        const matchesGrade = selectedGradeFilter === '전체' || s.grade.includes(selectedGradeFilter);
        return matchesSearch && matchesGrade;
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  }, [students, searchTerm, selectedGradeFilter]);

  // ----------------------------------------------------
  // 🌟 [신규 기능 핸들러] 다중 선택 토글 및 전체 선택/해제
  // ----------------------------------------------------
  const toggleSelectStudent = (studentId: string) => {
    setSelectedStudentIds(prev => {
      const next = new Set(prev);
      if (next.has(studentId)) next.delete(studentId);
      else next.add(studentId);
      return next;
    });
  };

  const isAllFilteredSelected = useMemo(() => {
    if (filteredAndSortedStudents.length === 0) return false;
    return filteredAndSortedStudents.every(s => selectedStudentIds.has(s.id));
  }, [filteredAndSortedStudents, selectedStudentIds]);

  const handleSelectAllFiltered = () => {
    if (isAllFilteredSelected) {
      setSelectedStudentIds(new Set());
    } else {
      const allIds = new Set(selectedStudentIds);
      filteredAndSortedStudents.forEach(s => allIds.add(s.id));
      setSelectedStudentIds(allIds);
    }
  };

  // ----------------------------------------------------
  // 🌟 [신규 기능 핸들러] 선택한 학생 학년 일괄 변경 적용
  // ----------------------------------------------------
  const handleApplyTargetGrade = async () => {
    const trimmed = targetGradeValue.trim();
    if (!trimmed) {
      return alert('변경할 학년을 입력하거나 선택해주세요.');
    }
    if (selectedStudentIds.size === 0) {
      return alert('선택된 학생이 없습니다.');
    }

    setTargetSaving(true);
    try {
      const res = await fetch('/api/drive/students/grade', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'target_update',
          studentIds: Array.from(selectedStudentIds),
          targetGrade: trimmed,
          resetUnlockedFolders: targetResetFolders,
          renameDriveFolder: targetRenameDrive,
        }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        alert(`✅ ${data.message || '학년 변경이 완료되었습니다.'}`);
        setIsTargetGradeModalOpen(false);
        setSelectedStudentIds(new Set());
        setIsSelectMode(false);
        await fetchStudents();
      } else {
        alert(`변경 실패: ${data.error || '오류가 발생했습니다.'}`);
      }
    } catch (err) {
      console.error('학년 변경 통신 오류:', err);
      alert('통신 중 오류가 발생했습니다.');
    } finally {
      setTargetSaving(false);
    }
  };

  // ----------------------------------------------------
  // 🌟 [신규 기능 핸들러] 전체 1학년 일괄 진급 실행
  // ----------------------------------------------------
  const promotableStudents = useMemo(() => {
    return students
      .map(s => {
        const nextGrade = getPromotedGradeClient(s.grade, promoteHigh3Action);
        return {
          ...s,
          nextGrade,
          willChange: !!nextGrade && nextGrade !== s.grade,
        };
      })
      .filter(s => s.willChange);
  }, [students, promoteHigh3Action]);

  const promotionSummaryByGrade = useMemo(() => {
    const summary: Record<string, { count: number; next: string }> = {};
    students.forEach(s => {
      const nextGrade = getPromotedGradeClient(s.grade, promoteHigh3Action);
      if (nextGrade && nextGrade !== s.grade) {
        if (!summary[s.grade]) {
          summary[s.grade] = { count: 0, next: nextGrade };
        }
        summary[s.grade].count += 1;
      }
    });
    return summary;
  }, [students, promoteHigh3Action]);

  const handlePromoteAll = async () => {
    if (promotableStudents.length === 0) {
      return alert('진급 대상인 학생이 없습니다.');
    }

    const confirmMsg = `⚠️ [주의] 총 ${promotableStudents.length}명의 학생을 1학년씩 진급시키겠습니까?\n\n이 작업은 각 학생의 학년 정보를 다음 학년으로 변경하며, 선택한 옵션에 따라 구글 드라이브 폴더명과 라이브러리 권한이 동기화됩니다.`;
    if (!window.confirm(confirmMsg)) return;

    setPromoteSaving(true);
    try {
      const res = await fetch('/api/drive/students/grade', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'promote_all',
          high3Action: promoteHigh3Action,
          resetUnlockedFolders: promoteResetFolders,
          renameDriveFolder: promoteRenameDrive,
        }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        alert(`🎉 ${data.message || '전체 진급이 성공적으로 완료되었습니다!'}`);
        setIsPromoteModalOpen(false);
        await fetchStudents();
      } else {
        alert(`진급 실패: ${data.error || '오류가 발생했습니다.'}`);
      }
    } catch (err) {
      console.error('일괄 진급 오류:', err);
      alert('진급 처리 중 오류가 발생했습니다.');
    } finally {
      setPromoteSaving(false);
    }
  };

  // ----------------------------------------------------
  // 🌟 [신규 기능 핸들러] 개별 학생 빠른 학년 변경 저장
  // ----------------------------------------------------
  const handleQuickGradeSave = async () => {
    if (!quickGradeStudent) return;
    const trimmed = quickGradeValue.trim();
    if (!trimmed) return alert('학년을 입력해주세요.');

    setQuickGradeSaving(true);
    try {
      const res = await fetch('/api/drive/students/grade', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'target_update',
          studentIds: [quickGradeStudent.id],
          targetGrade: trimmed,
          resetUnlockedFolders: quickResetFolders,
          renameDriveFolder: quickRenameDrive,
        }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        setStudents(prev => prev.map(s => 
          s.id === quickGradeStudent.id ? { 
            ...s, 
            grade: trimmed, 
            unlocked_folders: quickResetFolders
              ? (data.updatedUnlockedMap?.[quickGradeStudent.id] ?? [])
              : s.unlocked_folders 
          } : s
        ));
        setQuickGradeStudent(null);
      } else {
        alert(`변경 실패: ${data.error || '오류가 발생했습니다.'}`);
      }
    } catch (err) {
      console.error('빠른 학년 변경 에러:', err);
      alert('오류가 발생했습니다.');
    } finally {
      setQuickGradeSaving(false);
    }
  };

  const renderTreeNode = (node: FolderNode, depth: number = 0) => {
    const isExpanded = expandedNodes.has(node.drive_id);
    const unlockedSet = new Set(selectedStudent?.unlocked_folders || []);
    const selfChecked = unlockedSet.has(node.drive_id);
    const checkState = getNodeCheckState(node, selectedStudent?.unlocked_folders);
    const hasChildren = node.children.length > 0;

    return (
      <div key={node.drive_id} className="w-full">
        <div 
          className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl transition-all select-none border ${
            depth === 0
              ? checkState === 'all'
                ? 'bg-indigo-50/90 border-indigo-300 shadow-xs'
                : selfChecked || checkState === 'some'
                ? 'bg-indigo-50/40 border-indigo-200'
                : 'bg-slate-50 border-slate-200 hover:border-slate-300'
              : checkState === 'all'
              ? 'bg-indigo-50/70 border-indigo-200'
              : selfChecked || checkState === 'some'
              ? 'bg-indigo-50/30 border-indigo-100'
              : 'bg-white hover:bg-slate-50 border-slate-100 hover:border-slate-200'
          }`}
        >
          {hasChildren ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                toggleExpand(node.drive_id);
              }}
              className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition-all shrink-0"
            >
              {isExpanded ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
            </button>
          ) : (
            <div className="w-6 shrink-0" />
          )}

          <div 
            onClick={() => toggleNodeSelection(node)}
            className="flex items-center gap-3 flex-1 min-w-0 cursor-pointer"
          >
            {checkState === 'all' ? (
              <CheckSquare size={20} className="text-indigo-600 shrink-0" />
            ) : selfChecked ? (
              <CheckSquare size={20} className="text-indigo-500 shrink-0" />
            ) : checkState === 'some' ? (
              <MinusSquare size={20} className="text-indigo-500 shrink-0" />
            ) : (
              <Square size={20} className="text-slate-300 shrink-0" />
            )}

            {hasChildren ? (
              isExpanded ? (
                <FolderOpen size={19} className="text-amber-500 shrink-0" />
              ) : (
                <Folder size={19} className="text-amber-500 shrink-0" />
              )
            ) : (
              <Folder size={16} className="text-slate-400 shrink-0" />
            )}

            <span 
              className={`truncate ${
                depth === 0 
                  ? 'text-base font-black text-slate-800' 
                  : depth === 1 
                  ? 'text-sm font-bold text-slate-700' 
                  : 'text-sm font-semibold text-slate-600'
              } ${checkState === 'all' || selfChecked ? 'text-indigo-900 font-black' : ''}`}
            >
              {node.name}
            </span>

            {hasChildren && selfChecked && checkState === 'some' && (
              <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700 border border-indigo-200 shrink-0">
                이 폴더만
              </span>
            )}

            {hasChildren && (
              <span className="ml-auto text-[11px] font-bold text-slate-400 bg-white/80 border border-slate-200 px-2.5 py-0.5 rounded-full shrink-0">
                하위 {node.children.length}개
              </span>
            )}
          </div>
        </div>

        {hasChildren && isExpanded && (
          <div className="pl-4 ml-3 border-l-2 border-slate-200/80 mt-1.5 space-y-1.5">
            {node.children.map(child => renderTreeNode(child, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="p-8 max-w-[1200px] mx-auto animate-in fade-in slide-in-from-bottom-4 duration-700">
      
      {/* 🔐 회차 및 폴더 관리 설정창 (계층형 트리 구조 + 학년 구분 없는 권한 부여) */}
      {isModalOpen && selectedStudent && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-slate-900/80 backdrop-blur-sm" onClick={() => setIsModalOpen(false)} />
          
          <div 
            className="relative bg-white w-full max-w-2xl rounded-[32px] shadow-2xl flex flex-col animate-in zoom-in duration-200 overflow-hidden"
            style={{ maxHeight: '86vh' }} 
          >
            <div className="shrink-0 p-6 pb-4 border-b border-slate-100 flex justify-between items-center bg-slate-50/50 rounded-t-[32px]">
              <div>
                <h2 className="text-2xl font-black text-slate-800 tracking-tighter italic uppercase leading-none flex items-center gap-2 flex-wrap">
                  <span>{selectedStudent.name}</span>
                  <span className="text-xs px-2.5 py-1 rounded-lg bg-indigo-100 text-indigo-700 font-black not-italic">
                    {selectedStudent.grade}
                  </span>
                  <span className="text-indigo-600 font-bold text-xl not-italic">회차 및 폴더 관리</span>
                </h2>
                <p className="text-[11px] font-bold text-slate-400 mt-1.5">
                  학년 구분 없이 타 학년 폴더 권한을 추가·관리할 수 있습니다
                </p>
              </div>
              <button onClick={() => setIsModalOpen(false)} className="w-10 h-10 rounded-full bg-white shadow-sm flex items-center justify-center text-slate-400 hover:text-rose-500 transition-colors cursor-pointer">
                <X size={20} />
              </button>
            </div>

            {/* 학년 전환 탭 + 타 학년 안내 배너 */}
            <div className="shrink-0 px-6 py-3 bg-white border-b border-slate-100 space-y-2.5">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 scrollbar-none">
                {modalGradeTabs.map(g => {
                  const isStudentOwn = resolveBaseGrade(selectedStudent.grade) === g;
                  const countInGrade = unlockedCountByGrade[g] || 0;
                  const isActive = modalLibraryGrade === g;
                  return (
                    <button
                      key={g}
                      type="button"
                      onClick={() => handleSelectModalGradeTab(g)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all shrink-0 flex items-center gap-1.5 cursor-pointer border ${
                        isActive
                          ? isStudentOwn
                            ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                            : 'bg-violet-600 text-white border-violet-600 shadow-sm'
                          : 'bg-slate-50 text-slate-600 border-slate-200 hover:border-indigo-300'
                      }`}
                    >
                      <span>{g}{isStudentOwn ? ' (본인)' : ''}</span>
                      {countInGrade > 0 && (
                        <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${
                          isActive
                            ? 'bg-white/25 text-white'
                            : isStudentOwn
                            ? 'bg-indigo-100 text-indigo-700'
                            : 'bg-violet-100 text-violet-700'
                        }`}>
                          {countInGrade}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {modalLibraryGrade !== resolveBaseGrade(selectedStudent.grade) && (
                <div className="px-3.5 py-2 rounded-xl bg-violet-50 border border-violet-200/80 text-[11px] font-bold text-violet-800 flex items-center gap-2">
                  <Sparkles size={14} className="text-violet-600 shrink-0" />
                  <span>
                    타 학년(<strong>{modalLibraryGrade}</strong>) 과정 선택 중 · 권한을 부여하면 학생 라이브러리의 <strong>{modalLibraryGrade}</strong> 루트 폴더에서 열람할 수 있습니다.
                  </span>
                </div>
              )}
            </div>

            <div className="shrink-0 px-6 py-2.5 bg-slate-50/90 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-bold text-slate-500">
                  [{modalLibraryGrade}] 열린 폴더: <strong className="text-indigo-600 font-black">{currentTabUnlockedCount}</strong> / {allTreeIds.length}개
                </span>
                <span className="text-slate-300">|</span>
                <span className="font-bold text-slate-500">
                  전체 합계: <strong className="text-violet-700 font-black">{(selectedStudent.unlocked_folders || []).length}개</strong>
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  role="switch"
                  aria-checked={modalAutoCheckSubfolders}
                  onClick={() => setModalAutoCheckSubfolders(prev => !prev)}
                  className="flex items-center gap-2 px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:border-indigo-300 transition-all cursor-pointer shadow-2xs"
                  title="ON: 상위 폴더 체크 시 하위 폴더 전체 자동 체크 / OFF: 선택한 폴더만 개별 체크"
                >
                  <span className="text-[11px] font-black text-slate-600">하위 자동체크</span>
                  <span className={`relative inline-flex h-4 w-8 items-center rounded-full transition-colors ${
                    modalAutoCheckSubfolders ? 'bg-indigo-600' : 'bg-slate-300'
                  }`}>
                    <span className={`inline-block h-3 w-3 transform rounded-full bg-white transition-transform shadow-2xs ${
                      modalAutoCheckSubfolders ? 'translate-x-4' : 'translate-x-0.5'
                    }`} />
                  </span>
                  <span className={`text-[10px] font-black ${modalAutoCheckSubfolders ? 'text-indigo-600' : 'text-slate-400'}`}>
                    {modalAutoCheckSubfolders ? 'ON' : 'OFF'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handleToggleExpandAll}
                  className="text-[11px] font-bold text-indigo-600 hover:text-indigo-800 bg-white px-3 py-1.5 rounded-lg border border-slate-200 shadow-xs transition-all cursor-pointer"
                >
                  {allTreeIds.some(id => expandedNodes.has(id)) ? '모두 접기' : '모두 펼치기'}
                </button>
              </div>
            </div>
            
            <div className="flex-1 p-6 bg-white overflow-y-auto">
              {modalLoading ? (
                <div className="h-full flex items-center justify-center py-20"><Loader2 size={40} className="animate-spin text-indigo-500" /></div>
              ) : treeRoots.length > 0 ? (
                <div className="space-y-2">
                  {treeRoots.map(root => renderTreeNode(root, 0))}
                </div>
              ) : (
                <div className="h-full flex items-center justify-center py-20">
                  <p className="text-center text-slate-400 font-bold italic text-lg">{modalLibraryGrade} 폴더 데이터가 없습니다.</p>
                </div>
              )}
            </div>

            <div className="shrink-0 p-5 sm:p-6 bg-slate-50 border-t border-slate-100 flex flex-col sm:flex-row items-stretch sm:items-center gap-3 rounded-b-[32px]">
              <button 
                type="button"
                onClick={handleToggleSelectAll}
                className="px-4 py-3.5 bg-white border-2 border-slate-200 text-slate-600 font-black rounded-xl text-xs hover:bg-slate-100 transition-all shadow-sm shrink-0 cursor-pointer"
              >
                {isAllTreeSelected ? `${modalLibraryGrade} 전체 해제` : `${modalLibraryGrade} 전체 선택`}
              </button>
              <button 
                type="button"
                onClick={() => saveFolderPermissions(selectedStudent.unlocked_folders || [])}
                disabled={modalLoading}
                className="flex-1 bg-slate-900 text-white font-black py-3.5 rounded-xl shadow-xl hover:bg-indigo-600 transition-all flex items-center justify-center gap-2 text-sm sm:text-base uppercase tracking-wider cursor-pointer"
              >
                {modalLoading ? <Loader2 size={18} className="animate-spin" /> : 'Save Permissions'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 비번 변경 모달 */}
      {pwdStudent && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-slate-900/80 backdrop-blur-sm" onClick={() => { setPwdStudent(null); setNewPwd(''); }} />
          <div className="relative bg-white rounded-[32px] p-8 w-full max-w-sm shadow-2xl animate-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between mb-6">
              <div>
                <h3 className="text-lg font-black text-slate-800 tracking-tight">비번 변경</h3>
                <p className="text-xs text-slate-400 font-bold mt-0.5">{pwdStudent.name} · {pwdStudent.grade}</p>
              </div>
              <button onClick={() => { setPwdStudent(null); setNewPwd(''); }} className="text-slate-300 hover:text-slate-600 transition-colors">
                <X size={22} />
              </button>
            </div>
            <div className="mb-2">
              <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2 block">새 비번 (4자리 숫자)</label>
              <input
                type="text"
                maxLength={4}
                value={newPwd}
                onChange={e => setNewPwd(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="0000"
                className="w-full bg-slate-50 border border-slate-200 rounded-2xl py-4 px-5 text-center text-3xl font-black text-slate-800 tracking-[0.3em] focus:outline-none focus:ring-2 focus:ring-indigo-400 transition-all"
                autoFocus
                onKeyDown={e => e.key === 'Enter' && handleSavePwd()}
              />
            </div>
            <p className="text-[10px] text-slate-400 mb-6 text-center">
              현재: <span className="font-black text-amber-600">
                {pwdStudent.password 
                  ? (pwdStudent.password.startsWith('$2') ? '🔒 이전 버전 암호화됨 (새 번호 설정 시 평문 유지)' : pwdStudent.password) 
                  : '없음'}
              </span>
            </p>
            <div className="flex gap-3">
              <button onClick={() => { setPwdStudent(null); setNewPwd(''); }} className="flex-1 py-3.5 bg-slate-100 text-slate-500 rounded-2xl font-bold hover:bg-slate-200 transition-all">취소</button>
              <button
                onClick={handleSavePwd}
                disabled={pwdSaving || newPwd.length !== 4}
                className="flex-1 py-3.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-2xl font-black transition-all disabled:bg-slate-300 flex items-center justify-center gap-2"
              >
                {pwdSaving ? <Loader2 size={18} className="animate-spin" /> : '저장'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 🌟 [신규 모달 1] 선택한 학생 학년 일괄 변경 모달 */}
      {isTargetGradeModalOpen && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-slate-900/80 backdrop-blur-sm" onClick={() => setIsTargetGradeModalOpen(false)} />
          <div className="relative bg-white rounded-[32px] p-7 w-full max-w-md shadow-2xl animate-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between mb-5">
              <div>
                <h3 className="text-xl font-black text-slate-800 tracking-tight">선택 학생 학년 변경</h3>
                <p className="text-xs text-indigo-600 font-bold mt-1">총 {selectedStudentIds.size}명의 학생이 선택되었습니다.</p>
              </div>
              <button onClick={() => setIsTargetGradeModalOpen(false)} className="text-slate-300 hover:text-slate-600 transition-colors">
                <X size={22} />
              </button>
            </div>

            {/* 변경 대상 학생 미리보기 칩 */}
            <div className="mb-5 max-h-24 overflow-y-auto p-3 bg-slate-50 rounded-2xl border border-slate-100 flex flex-wrap gap-1.5">
              {students.filter(s => selectedStudentIds.has(s.id)).map(st => (
                <span key={st.id} className="text-[11px] font-bold bg-white text-slate-700 px-2.5 py-1 rounded-xl border border-slate-200 shadow-2xs">
                  {st.name} <span className="text-slate-400">({st.grade})</span>
                </span>
              ))}
            </div>

            {/* 목표 학년 선택 */}
            <div className="mb-5 space-y-2">
              <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest block">변경할 목표 학년 선택</label>
              <div className="grid grid-cols-3 gap-2">
                {['중1', '중2', '중3', '고1', '고2', '고3'].map(g => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setTargetGradeValue(g)}
                    className={`py-2.5 rounded-xl font-black text-xs transition-all border ${
                      targetGradeValue === g
                        ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:border-indigo-300'
                    }`}
                  >
                    {g}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={targetGradeValue}
                onChange={e => setTargetGradeValue(e.target.value)}
                placeholder="또는 직접 입력 (예: 고2-A, 졸업)"
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-xs font-bold text-slate-700 focus:ring-2 focus:ring-indigo-400 outline-none transition-all mt-2"
              />
            </div>

            {/* 부가 옵션 */}
            <div className="mb-6 space-y-2.5 p-3.5 bg-slate-50/70 rounded-2xl border border-slate-100 text-xs">
              <label className="flex items-center gap-2.5 cursor-pointer font-bold text-slate-700">
                <input
                  type="checkbox"
                  checked={targetResetFolders}
                  onChange={e => setTargetResetFolders(e.target.checked)}
                  className="rounded text-indigo-600 focus:ring-indigo-500 w-4 h-4"
                />
                <span>이전 학년 라이브러리 폴더 권한 초기화 <span className="text-indigo-600 font-extrabold">(상위·선행 학년 권한 유지)</span></span>
              </label>
              <p className="text-[10px] text-slate-400 pl-6 leading-snug">새 학년 미만(하위 학년) 폴더 권한만 정리하고, 목표 학년 이상(선행 오픈) 폴더 권한은 그대로 유지합니다.</p>

              <label className="flex items-center gap-2.5 cursor-pointer font-bold text-slate-700 pt-1">
                <input
                  type="checkbox"
                  checked={targetRenameDrive}
                  onChange={e => setTargetRenameDrive(e.target.checked)}
                  className="rounded text-indigo-600 focus:ring-indigo-500 w-4 h-4"
                />
                <span>구글 드라이브 폴더명 동기화 <span className="text-slate-400 font-normal">([새학년] 이름)</span></span>
              </label>
            </div>

            {/* 버튼 */}
            <div className="flex gap-3">
              <button onClick={() => setIsTargetGradeModalOpen(false)} className="flex-1 py-3.5 bg-slate-100 text-slate-500 rounded-2xl font-bold hover:bg-slate-200 transition-all text-xs">취소</button>
              <button
                onClick={handleApplyTargetGrade}
                disabled={targetSaving || !targetGradeValue.trim()}
                className="flex-1 py-3.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-2xl font-black transition-all disabled:bg-slate-300 flex items-center justify-center gap-2 text-xs shadow-md shadow-indigo-100"
              >
                {targetSaving ? <Loader2 size={16} className="animate-spin" /> : '학년 변경 실행'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 🌟 [신규 모달 2] 전체 1학년 일괄 진급 마법사 모달 */}
      {isPromoteModalOpen && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-slate-900/80 backdrop-blur-sm" onClick={() => setIsPromoteModalOpen(false)} />
          <div className="relative bg-white rounded-[32px] p-8 w-full max-w-lg shadow-2xl flex flex-col animate-in zoom-in-95 duration-200" style={{ maxHeight: '90vh' }}>
            
            {/* 상단 타이틀 */}
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-indigo-100 text-indigo-600 flex items-center justify-center">
                  <Sparkles size={20} />
                </div>
                <div>
                  <h3 className="text-xl font-black text-slate-800 tracking-tight leading-none">신학기 전체 1학년 일괄 진급</h3>
                  <p className="text-[11px] font-bold text-slate-400 mt-1">모든 학생을 다음 학년으로 일괄 승급합니다.</p>
                </div>
              </div>
              <button onClick={() => setIsPromoteModalOpen(false)} className="text-slate-300 hover:text-slate-600 transition-colors">
                <X size={22} />
              </button>
            </div>

            {/* 스크롤 본문 */}
            <div className="flex-1 overflow-y-auto py-5 space-y-5">
              
              {/* 진급 대상 요약 배너 */}
              <div className="bg-gradient-to-br from-indigo-50 to-violet-50 border border-indigo-100 rounded-2xl p-4 flex items-center justify-between">
                <div>
                  <div className="text-[10px] font-black text-indigo-500 uppercase tracking-widest">Promotion Target</div>
                  <div className="text-2xl font-black text-slate-800 mt-0.5">
                    총 <strong className="text-indigo-600">{promotableStudents.length}명</strong> 진급 대상
                  </div>
                </div>
                <div className="text-right text-xs font-bold text-slate-500">
                  전체 {students.length}명 중
                </div>
              </div>

              {/* 학년별 승급 규칙 미리보기 */}
              <div className="space-y-2">
                <div className="text-[10px] font-black text-slate-400 uppercase tracking-widest">학년별 승급 현황</div>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  {['중1', '중2', '중3', '고1', '고2'].map(g => {
                    const info = promotionSummaryByGrade[g];
                    return (
                      <div key={g} className="bg-slate-50 p-2.5 rounded-xl border border-slate-100 flex items-center justify-between">
                        <span className="font-black text-slate-700">{g} → {info?.next || PROMOTE_MAP[g]}</span>
                        <span className="font-extrabold text-indigo-600">{info?.count || 0}명</span>
                      </div>
                    );
                  })}
                  <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-100 flex items-center justify-between">
                    <span className="font-black text-slate-700">고3 → {promoteHigh3Action === 'graduated' ? '졸업' : '유지'}</span>
                    <span className="font-extrabold text-indigo-600">{promotionSummaryByGrade['고3']?.count || students.filter(s => s.grade.startsWith('고3')).length}명</span>
                  </div>
                </div>
              </div>

              {/* 고3 학생 처리 옵션 */}
              <div className="p-4 bg-slate-50 rounded-2xl border border-slate-100 space-y-2">
                <div className="text-[10px] font-black text-slate-500 uppercase tracking-widest">고3 학생 처리 방식 선택</div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setPromoteHigh3Action('keep')}
                    className={`p-3 rounded-xl text-left border transition-all ${
                      promoteHigh3Action === 'keep'
                        ? 'bg-white border-indigo-500 shadow-sm ring-2 ring-indigo-200'
                        : 'bg-white/60 border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="font-black text-xs text-slate-800">고3 학년 유지</div>
                    <div className="text-[10px] text-slate-400 font-bold mt-0.5">고3 학생은 학년 유지</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPromoteHigh3Action('graduated')}
                    className={`p-3 rounded-xl text-left border transition-all ${
                      promoteHigh3Action === 'graduated'
                        ? 'bg-white border-indigo-500 shadow-sm ring-2 ring-indigo-200'
                        : 'bg-white/60 border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="font-black text-xs text-slate-800">졸업생 처리</div>
                    <div className="text-[10px] text-slate-400 font-bold mt-0.5">'졸업'으로 변경</div>
                  </button>
                </div>
              </div>

              {/* 옵션 체크박스 */}
              <div className="space-y-2.5 p-3.5 bg-slate-50/70 rounded-2xl border border-slate-100 text-xs">
                <label className="flex items-center gap-2.5 cursor-pointer font-bold text-slate-700">
                  <input
                    type="checkbox"
                    checked={promoteResetFolders}
                    onChange={e => setPromoteResetFolders(e.target.checked)}
                    className="rounded text-indigo-600 focus:ring-indigo-500 w-4 h-4"
                  />
                  <span>이전 학년 라이브러리 폴더 권한 초기화 <span className="text-indigo-600 font-extrabold">(상위 학년 유지)</span></span>
                </label>
                <p className="text-[10px] text-slate-400 pl-6 leading-snug">새 학년 미만(하위 학년) 폴더 권한만 정리하고, 상위·선행 학년 폴더 권한은 그대로 유지합니다.</p>

                <label className="flex items-center gap-2.5 cursor-pointer font-bold text-slate-700 pt-1">
                  <input
                    type="checkbox"
                    checked={promoteRenameDrive}
                    onChange={e => setPromoteRenameDrive(e.target.checked)}
                    className="rounded text-indigo-600 focus:ring-indigo-500 w-4 h-4"
                  />
                  <span>구글 드라이브 폴더명 동기화 <span className="text-slate-400 font-normal">([새학년] 이름)</span></span>
                </label>
              </div>

              {/* 진급 대상 학생 목록 미리보기 */}
              <div className="space-y-2">
                <div className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
                  진급 대상 학생 명단 ({promotableStudents.length}명)
                </div>
                <div className="max-h-40 overflow-y-auto border border-slate-200 rounded-2xl divide-y divide-slate-100 bg-white">
                  {promotableStudents.map(st => (
                    <div key={st.id} className="p-2.5 px-3.5 flex items-center justify-between text-xs">
                      <span className="font-black text-slate-800">{st.name}</span>
                      <div className="flex items-center gap-2 font-bold">
                        <span className="text-slate-400">{st.grade}</span>
                        <ArrowRight size={12} className="text-indigo-500" />
                        <span className="text-indigo-600 font-black">{st.nextGrade}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

            </div>

            {/* 하단 버튼 */}
            <div className="pt-4 border-t border-slate-100 flex gap-3 shrink-0">
              <button 
                onClick={() => setIsPromoteModalOpen(false)} 
                className="flex-1 py-3.5 bg-slate-100 text-slate-500 rounded-2xl font-bold hover:bg-slate-200 transition-all text-xs"
              >
                취소
              </button>
              <button
                onClick={handlePromoteAll}
                disabled={promoteSaving || promotableStudents.length === 0}
                className="flex-1 py-3.5 bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500 text-white rounded-2xl font-black transition-all disabled:bg-slate-300 flex items-center justify-center gap-2 text-xs shadow-lg shadow-indigo-100"
              >
                {promoteSaving ? <Loader2 size={16} className="animate-spin" /> : '진급 일괄 실행'}
              </button>
            </div>

          </div>
        </div>
      )}

      {/* 🌟 [신규 모달 3] 개별 학생 빠른 학년 변경 모달 */}
      {quickGradeStudent && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-slate-900/80 backdrop-blur-sm" onClick={() => setQuickGradeStudent(null)} />
          <div className="relative bg-white rounded-[32px] p-7 w-full max-w-sm shadow-2xl animate-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-lg font-black text-slate-800 tracking-tight">학년 변경</h3>
                <p className="text-xs text-slate-400 font-bold mt-0.5">{quickGradeStudent.name} (현재: <span className="text-indigo-600">{quickGradeStudent.grade}</span>)</p>
              </div>
              <button onClick={() => setQuickGradeStudent(null)} className="text-slate-300 hover:text-slate-600 transition-colors">
                <X size={22} />
              </button>
            </div>

            <div className="mb-4 space-y-2">
              <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest block">새 학년 선택</label>
              <div className="grid grid-cols-3 gap-2">
                {['중1', '중2', '중3', '고1', '고2', '고3'].map(g => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setQuickGradeValue(g)}
                    className={`py-2 rounded-xl font-black text-xs transition-all border ${
                      quickGradeValue === g
                        ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:border-indigo-300'
                    }`}
                  >
                    {g}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={quickGradeValue}
                onChange={e => setQuickGradeValue(e.target.value)}
                placeholder="직접 입력 (예: 고2-A, 졸업)"
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-xs font-bold text-slate-700 focus:ring-2 focus:ring-indigo-400 outline-none transition-all mt-2"
              />
            </div>

            <div className="mb-5 space-y-2 p-3 bg-slate-50 rounded-xl border border-slate-100 text-xs">
              <label className="flex items-center gap-2 cursor-pointer font-bold text-slate-700">
                <input
                  type="checkbox"
                  checked={quickResetFolders}
                  onChange={e => setQuickResetFolders(e.target.checked)}
                  className="rounded text-indigo-600 focus:ring-indigo-500 w-3.5 h-3.5"
                />
                <span className="text-[11px]">이전 학년 폴더 권한 초기화 (상위 학년 유지)</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer font-bold text-slate-700">
                <input
                  type="checkbox"
                  checked={quickRenameDrive}
                  onChange={e => setQuickRenameDrive(e.target.checked)}
                  className="rounded text-indigo-600 focus:ring-indigo-500 w-3.5 h-3.5"
                />
                <span className="text-[11px]">구글 드라이브 폴더명 동기화</span>
              </label>
            </div>

            <div className="flex gap-2.5">
              <button onClick={() => setQuickGradeStudent(null)} className="flex-1 py-3 bg-slate-100 text-slate-500 rounded-xl font-bold hover:bg-slate-200 transition-all text-xs">취소</button>
              <button
                onClick={handleQuickGradeSave}
                disabled={quickGradeSaving || !quickGradeValue.trim()}
                className="flex-1 py-3 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl font-black transition-all disabled:bg-slate-300 flex items-center justify-center gap-2 text-xs shadow-md shadow-indigo-100"
              >
                {quickGradeSaving ? <Loader2 size={16} className="animate-spin" /> : '저장'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 🌟 [오라버니 요청] 신규 일괄 폴더 권한 관리 모달 (폴더 중심 + Diff 기반 안전 저장) */}
      {isBatchFolderModalOpen && (
        <div className="fixed inset-0 z-[115] flex items-center justify-center p-3 sm:p-6 animate-in fade-in duration-200">
          <div 
            className="absolute inset-0 bg-slate-900/80 backdrop-blur-sm" 
            onClick={() => setIsBatchFolderModalOpen(false)} 
          />

          <div 
            className="relative bg-white w-full max-w-5xl rounded-[32px] shadow-2xl flex flex-col animate-in zoom-in-95 duration-200 overflow-hidden"
            style={{ maxHeight: '90vh' }}
          >
            {/* 1. 상단 모달 헤더 */}
            <div className="shrink-0 p-5 sm:p-6 border-b border-slate-100 flex items-center justify-between bg-gradient-to-r from-violet-50/50 via-fuchsia-50/30 to-white">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-gradient-to-tr from-violet-600 to-fuchsia-600 text-white flex items-center justify-center shadow-md shadow-violet-200 shrink-0">
                  <FolderLock size={22} />
                </div>
                <div>
                  <h2 className="text-xl sm:text-2xl font-black text-slate-800 tracking-tight leading-none flex items-center gap-2">
                    <span>폴더별 학생 권한 관리</span>
                    <span className="text-xs px-2.5 py-0.5 rounded-full bg-violet-100 text-violet-700 font-bold border border-violet-200">
                      폴더 중심 일괄 배정
                    </span>
                  </h2>
                  <p className="text-xs text-slate-400 font-bold mt-1">
                    왼쪽에서 폴더를 선택하고, 우측에서 원하는 학생에게 권한을 부여한 뒤 [DB 반영] 버튼을 누르세요.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsBatchFolderModalOpen(false)}
                className="w-10 h-10 rounded-2xl bg-white/80 hover:bg-slate-100 border border-slate-200 text-slate-400 hover:text-slate-700 flex items-center justify-center transition-all cursor-pointer shadow-2xs"
              >
                <X size={20} />
              </button>
            </div>

            {/* 2. 중앙 좌우 분할 콘텐츠 (좌측: 폴더트리 5열 / 우측: 학생현황 7열) */}
            <div className="flex-1 grid grid-cols-1 md:grid-cols-12 divide-y md:divide-y-0 md:divide-x divide-slate-100 overflow-hidden min-h-0 bg-white">
              
              {/* [좌측 패널] 1. 대상 라이브러리 폴더 선택 */}
              <div className="md:col-span-5 flex flex-col h-full overflow-hidden bg-slate-50/40">
                {/* 좌측 헤더 */}
                <div className="p-4 border-b border-slate-100 bg-white/70 space-y-2.5 shrink-0">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-xs font-black text-slate-800 flex items-center gap-1.5 uppercase tracking-wide">
                      <FolderOpen size={15} className="text-violet-600" />
                      1. 대상 라이브러리 폴더 선택
                    </span>

                    {/* 🌟 하위 폴더 자동 체크 ON/OFF 토글 */}
                    <button
                      type="button"
                      role="switch"
                      aria-checked={batchAutoCheckSubfolders}
                      onClick={() => setBatchAutoCheckSubfolders(prev => !prev)}
                      className="flex items-center gap-2 px-2.5 py-1 rounded-xl bg-white border border-slate-200 hover:border-violet-300 transition-all cursor-pointer shadow-2xs"
                      title="ON: 상위 폴더 클릭 시 모든 하위 폴더를 자동으로 체크합니다. / OFF: 클릭한 폴더 1개만 체크합니다."
                    >
                      <span className="text-[11px] font-black text-slate-700">하위 폴더 자동 체크</span>
                      <span className={`relative inline-flex h-4.5 w-8.5 items-center rounded-full transition-colors ${
                        batchAutoCheckSubfolders ? 'bg-violet-600' : 'bg-slate-300'
                      }`}>
                        <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform shadow-2xs ${
                          batchAutoCheckSubfolders ? 'translate-x-4.5' : 'translate-x-0.5'
                        }`} />
                      </span>
                      <span className={`text-[10px] font-black ${batchAutoCheckSubfolders ? 'text-violet-700' : 'text-slate-400'}`}>
                        {batchAutoCheckSubfolders ? 'ON' : 'OFF'}
                      </span>
                    </button>
                  </div>

                  <p className="text-[10px] font-bold text-slate-400 leading-tight">
                    {batchAutoCheckSubfolders
                      ? 'ON: 상위 폴더를 체크하면 모든 하위 폴더가 자동으로 함께 선택됩니다.'
                      : 'OFF: 클릭한 폴더 본인만 개별 선택·해제됩니다.'}
                  </p>

                  {/* 학년 탭 버튼 */}
                  <div className="flex items-center gap-1 overflow-x-auto pb-0.5 scrollbar-none">
                    {['중1', '중2', '중3', '고1', '고2', '고3'].map(g => (
                      <button
                        key={g}
                        type="button"
                        onClick={() => {
                          setBatchLibraryGrade(g);
                          fetchBatchLibraryTree(g);
                        }}
                        className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all shrink-0 cursor-pointer ${
                          batchLibraryGrade === g
                            ? 'bg-violet-600 text-white shadow-xs'
                            : 'bg-white text-slate-600 border border-slate-200 hover:border-violet-300'
                        }`}
                      >
                        {g}
                      </button>
                    ))}
                  </div>

                  {/* 선택된 폴더 개수 및 초기화 바 */}
                  <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100">
                    <span className={`text-[11px] font-black px-2.5 py-0.5 rounded-lg border ${
                      targetBatchFolderIds.length > 0
                        ? 'bg-violet-100/80 text-violet-800 border-violet-200'
                        : 'bg-slate-100 text-slate-500 border-slate-200'
                    }`}>
                      선택된 폴더: <strong>{targetBatchFolderIds.length}개</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedBatchFolderIds(new Set());
                        setPrimaryBatchFolder(null);
                      }}
                      disabled={targetBatchFolderIds.length === 0}
                      className="text-[11px] font-bold text-slate-500 hover:text-slate-800 bg-white px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      선택 초기화
                    </button>
                  </div>
                </div>

                {/* 폴더 트리 목록 */}
                <div className="flex-1 overflow-y-auto p-3 space-y-1 bg-white/50">
                  {batchLoading ? (
                    <div className="py-20 flex flex-col items-center justify-center gap-2 text-slate-400">
                      <Loader2 size={24} className="animate-spin text-violet-600" />
                      <span className="text-xs font-bold">라이브러리 폴더를 불러오는 중...</span>
                    </div>
                  ) : batchTreeRoots.length === 0 ? (
                    <div className="py-20 text-center text-xs font-bold text-slate-400">
                      선택한 학년({batchLibraryGrade})에 등록된 라이브러리 폴더가 없습니다.
                    </div>
                  ) : (
                    batchTreeRoots.map(root => renderBatchTreeNode(root, 0))
                  )}
                </div>
              </div>

              {/* [우측 패널] 2. 학생별 권한 현황 및 일괄 부여 */}
              <div className="md:col-span-7 flex flex-col h-full overflow-hidden bg-white">
                {/* 상단 타겟 배너 및 필터 */}
                <div className="p-4 border-b border-slate-100 bg-gradient-to-r from-violet-50/60 via-fuchsia-50/30 to-white space-y-3 shrink-0">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-xs font-black text-slate-800 flex items-center gap-1.5 uppercase tracking-wide">
                        <Users size={15} className="text-violet-600" />
                        2. 학생별 권한 현황 & 부여
                      </span>
                      <div className="text-xs font-bold text-slate-600 mt-1 flex items-center gap-1.5 flex-wrap">
                        <span className="text-slate-400 shrink-0">대상 폴더:</span>
                        {targetBatchFolderIds.length > 0 ? (
                          <span className="px-2 py-0.5 rounded-lg bg-violet-100 text-violet-800 font-black border border-violet-200 flex items-center gap-1 truncate max-w-xs sm:max-w-md">
                            <Folder size={12} className="text-violet-600 shrink-0" />
                            <span className="truncate">
                              {primaryBatchFolder
                                ? (getFolderPath(primaryBatchFolder.drive_id, batchTreeRoots)?.join(' > ') || primaryBatchFolder.name)
                                : `${targetBatchFolderIds.length}개 폴더 선택됨`}
                              {targetBatchFolderIds.length > 1 && primaryBatchFolder
                                ? ` 외 ${targetBatchFolderIds.length - 1}개 (총 ${targetBatchFolderIds.length}개)`
                                : ''}
                            </span>
                          </span>
                        ) : (
                          <span className="text-amber-600 font-bold">왼쪽에서 폴더를 체크해주세요</span>
                        )}
                      </div>
                    </div>

                    {targetBatchFolderIds.length > 0 && (
                      <div className="flex items-center gap-1.5 text-[11px] font-bold shrink-0 flex-wrap">
                        <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200">
                          전체 보유 <strong>{batchFullOwnedCountInFilter}</strong>명
                        </span>
                        {batchPartialOwnedCountInFilter > 0 && (
                          <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-700 border border-amber-200">
                            일부 보유 <strong>{batchPartialOwnedCountInFilter}</strong>명
                          </span>
                        )}
                        <span className="px-2 py-0.5 rounded-md bg-violet-50 text-violet-700 border border-violet-200">
                          신규 대기 <strong>{newlyGrantedStudents.length}</strong>명
                        </span>
                      </div>
                    )}
                  </div>

                  {/* 학생 필터 칩 + 검색창 + 빠른 일괄 버튼 */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100">
                    <div className="flex items-center gap-1 overflow-x-auto pb-0.5 scrollbar-none">
                      {['ALL', '중1', '중2', '중3', '고1', '고2', '고3'].map(g => (
                        <button
                          key={g}
                          type="button"
                          onClick={() => setBatchStudentGradeFilter(g)}
                          className={`px-2.5 py-1 rounded-xl text-xs font-black transition-all shrink-0 cursor-pointer ${
                            batchStudentGradeFilter === g
                              ? 'bg-violet-600 text-white shadow-xs'
                              : 'bg-white text-slate-600 border border-slate-200 hover:border-violet-300'
                          }`}
                        >
                          {g === 'ALL' ? '전체' : g}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-1.5 flex-1 sm:flex-none justify-end">
                      <div className="relative w-32 sm:w-40">
                        <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                        <input
                          type="text"
                          value={batchStudentSearch}
                          onChange={e => setBatchStudentSearch(e.target.value)}
                          placeholder="학생 이름 검색..."
                          className="w-full bg-white border border-slate-200 rounded-xl pl-7 pr-2.5 py-1 text-xs font-bold text-slate-700 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-violet-400"
                        />
                      </div>

                      <button
                        type="button"
                        onClick={handleGrantAllUnassigned}
                        disabled={targetBatchFolderIds.length === 0 || unassignedStudentsInFilter.length === 0}
                        className="px-2.5 py-1 bg-violet-100 hover:bg-violet-200 text-violet-900 border border-violet-200 rounded-xl text-xs font-black transition-all shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shadow-2xs"
                        title="현재 필터된 학생 중 선택 폴더가 전부 열리지 않은 학생 모두에게 부여 대기 체크"
                      >
                        + 미보유자 전체 부여 ({unassignedStudentsInFilter.length})
                      </button>

                      <button
                        type="button"
                        onClick={() => setPendingBatchStudentIds(new Set())}
                        disabled={pendingBatchStudentIds.size === 0}
                        className="px-2.5 py-1 bg-white border border-slate-200 hover:bg-slate-100 text-slate-600 rounded-xl text-xs font-bold transition-all shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shadow-2xs"
                      >
                        전체 해제
                      </button>
                    </div>
                  </div>
                </div>

                {/* 학생 카드 목록 (2열 그리드 스크롤) */}
                <div className="flex-1 overflow-y-auto p-3 sm:p-4 bg-slate-50/30">
                  {targetBatchFolderIds.length === 0 ? (
                    <div className="py-24 flex flex-col items-center justify-center gap-2 text-slate-400">
                      <FolderOpen size={36} className="text-slate-300 stroke-1" />
                      <span className="text-xs font-bold">왼쪽에서 대상 라이브러리 폴더를 체크해주세요.</span>
                    </div>
                  ) : batchFilteredStudents.length === 0 ? (
                    <div className="py-20 text-center text-xs font-bold text-slate-400">
                      해당 조건의 학생이 없습니다.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {batchFilteredStudents.map(st => {
                        const { ownedCount, total, missingCount, isFullOwned, isPartialOwned } = getStudentBatchOwnership(st);
                        const isPending = pendingBatchStudentIds.has(st.id);

                        return (
                          <div
                            key={st.id}
                            onClick={() => {
                              if (isFullOwned) return;
                              setPendingBatchStudentIds(prev => {
                                const next = new Set(prev);
                                if (next.has(st.id)) next.delete(st.id);
                                else next.add(st.id);
                                return next;
                              });
                            }}
                            className={`p-3 rounded-2xl border transition-all select-none ${
                              isFullOwned
                                ? 'bg-emerald-50/70 border-emerald-200/80 text-emerald-950 cursor-default'
                                : isPending
                                ? 'bg-violet-50 border-2 border-violet-500 shadow-sm text-violet-950 cursor-pointer active:scale-[0.99]'
                                : isPartialOwned
                                ? 'bg-amber-50/40 border-amber-200/80 hover:border-violet-300 text-slate-700 hover:shadow-xs cursor-pointer active:scale-[0.99]'
                                : 'bg-white border-slate-200/80 hover:border-violet-300 text-slate-700 hover:shadow-xs cursor-pointer active:scale-[0.99]'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                                  isFullOwned 
                                    ? 'bg-emerald-100 text-emerald-700' 
                                    : isPending 
                                    ? 'bg-violet-600 text-white' 
                                    : 'bg-slate-100 text-slate-400'
                                }`}>
                                  {isFullOwned ? (
                                    <CheckCircle2 size={16} />
                                  ) : isPending ? (
                                    <Check size={16} className="stroke-[3]" />
                                  ) : (
                                    <Square size={16} />
                                  )}
                                </div>
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-black text-xs text-slate-800 truncate">{st.name}</span>
                                    <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-slate-100 text-slate-600">
                                      {st.grade}
                                    </span>
                                    {!st.grade.startsWith(batchLibraryGrade) && (
                                      <span className="text-[10px] font-black px-1.5 py-0.2 rounded bg-violet-100 text-violet-700 border border-violet-200/70">
                                        타 학년
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[10px] text-slate-400 font-semibold truncate mt-0.5">
                                    현재 {(st.unlocked_folders || []).length}개 오픈됨
                                    {isPartialOwned && (
                                      <span className="text-amber-700 font-bold ml-1">
                                        · 선택 중 {ownedCount}/{total} 보유
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>

                              {/* 상태 뱃지 */}
                              <div className="shrink-0 text-right">
                                {isFullOwned ? (
                                  <span className="inline-flex items-center gap-1 text-[11px] font-extrabold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200">
                                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                                    권한 있음
                                  </span>
                                ) : isPending ? (
                                  <span className="inline-flex items-center gap-1 text-[11px] font-extrabold px-2 py-0.5 rounded-full bg-violet-600 text-white shadow-xs animate-in zoom-in-95">
                                    <Sparkles size={11} />
                                    +{missingCount}개 부여
                                  </span>
                                ) : isPartialOwned ? (
                                  <span className="inline-flex items-center gap-1 text-[11px] font-extrabold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200">
                                    일부 {ownedCount}/{total}
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 border border-slate-200">
                                    권한 없음
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

            </div>

            {/* 3. 하단 설정 & DB 반영 툴바 (Diff 기반 안전 저장) */}
            <div className="shrink-0 p-4 sm:p-5 border-t border-slate-100 bg-slate-50/80 flex flex-col sm:flex-row items-center justify-between gap-4">
              <div className="flex items-center gap-2 text-xs">
                <span className="font-black text-slate-700 shrink-0">변경 감지:</span>
                {newlyGrantedStudents.length > 0 ? (
                  <span className="px-3 py-1.5 rounded-xl bg-violet-100 text-violet-900 font-black border border-violet-200 flex items-center gap-1.5 flex-wrap">
                    <Sparkles size={14} className="text-violet-600" />
                    <span>
                      신규 <strong>{newlyGrantedStudents.length}명</strong>에게{' '}
                      <strong>
                        [{primaryBatchFolder ? primaryBatchFolder.name : '선택 폴더'}
                        {targetBatchFolderIds.length > 1 ? ` 외 ${targetBatchFolderIds.length - 1}개` : ''}]
                      </strong>{' '}
                      권한 부여 대기 중
                    </span>
                    <span className="text-[10px] text-violet-600 font-medium ml-1">
                      (기존 보유 및 미선택 학생 안전 보존)
                    </span>
                  </span>
                ) : (
                  <span className="text-slate-400 font-semibold">
                    신규 권한 부여 대상이 없습니다. (학생 카드를 클릭하거나 '+ 미보유자 전체 부여'를 누르세요)
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2.5 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => setIsBatchFolderModalOpen(false)}
                  className="flex-1 sm:flex-none px-4 py-2.5 rounded-2xl bg-white border border-slate-200 text-slate-600 font-bold text-xs hover:bg-slate-100 transition-all cursor-pointer shadow-2xs"
                >
                  취소
                </button>
                <button
                  type="button"
                  onClick={handleApplyBatchFolderPermissions}
                  disabled={batchSaving || newlyGrantedStudents.length === 0 || targetBatchFolderIds.length === 0}
                  className="flex-1 sm:flex-none px-5 py-2.5 rounded-2xl bg-gradient-to-r from-violet-600 to-fuchsia-600 hover:from-violet-500 hover:to-fuchsia-500 text-white font-black text-xs transition-all shadow-md shadow-violet-200 disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2 cursor-pointer active:scale-98"
                >
                  {batchSaving ? (
                    <>
                      <Loader2 size={15} className="animate-spin" />
                      <span>DB 반영 중...</span>
                    </>
                  ) : (
                    <>
                      <Check size={15} />
                      <span>
                        💾 DB 반영 ({newlyGrantedStudents.length}명 저장)
                      </span>
                    </>
                  )}
                </button>
              </div>
            </div>

          </div>
        </div>
      )}

      {/* 🌟 [오라버니 요청] 일괄 권한 부여 완료 상단 플로팅 토스트 */}
      {batchToastMsg && (
        <div className="fixed top-8 left-1/2 -translate-x-1/2 z-[200] bg-slate-900/95 text-white px-6 py-3.5 rounded-2xl shadow-2xl border border-indigo-500/30 font-black text-xs sm:text-sm flex items-center gap-3 animate-in slide-in-from-top-4 duration-300 backdrop-blur-md">
          <Sparkles size={18} className="text-amber-400 shrink-0" />
          <span>{batchToastMsg}</span>
        </div>
      )}

      {/* 헤더 섹션 */}
      <div className="flex justify-between items-end mb-10">
        <div>
          <h1 className="text-3xl font-black text-slate-800 tracking-tight mb-2 italic uppercase leading-none">EduOS Student Center</h1>
          <p className="text-slate-500 font-medium font-sans uppercase text-[10px] tracking-widest opacity-60">Database Management & Access Control</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => fetchStudents(0)}
            disabled={fetching}
            className="flex items-center gap-1.5 px-3 py-2 bg-white hover:bg-slate-50 text-slate-600 rounded-full text-xs font-bold border border-slate-200 shadow-xs transition-all active:scale-95 cursor-pointer disabled:opacity-50"
            title="학생 목록 새로고침"
          >
            <RefreshCw size={14} className={fetching ? 'animate-spin text-indigo-600' : 'text-slate-500'} />
            <span className="hidden sm:inline">새로고침</span>
          </button>
          <div className="flex items-center gap-2 px-4 py-2 bg-indigo-50 text-indigo-600 rounded-full text-sm font-bold shadow-sm">
            <Users size={16} />
            총 {students.length}명
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        
        {/* 왼쪽: 학생 등록 폼 */}
        <div className="lg:col-span-1">
          <div className="bg-white border border-slate-200 rounded-[32px] p-6 shadow-sm sticky top-8">
            <div className="flex items-center gap-2 mb-6">
              <div className="w-8 h-8 bg-indigo-100 text-indigo-600 rounded-lg flex items-center justify-center">
                <UserPlus size={18} />
              </div>
              <h2 className="font-bold text-slate-800 text-lg italic uppercase tracking-tighter">New Student</h2>
            </div>

            <form onSubmit={handleAddStudent} className="space-y-4">
              <div>
                <label className="block text-xs font-black text-slate-400 uppercase tracking-widest mb-1.5 ml-1 leading-none">Name</label>
                <input 
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-100 rounded-2xl p-4 text-slate-700 focus:ring-2 focus:ring-indigo-500 transition-all outline-none font-bold text-xs"
                  placeholder="이름"
                />
              </div>
              <div>
                <label className="block text-xs font-black text-slate-400 uppercase tracking-widest mb-1.5 ml-1 leading-none">Grade</label>
                <input 
                  required
                  value={grade}
                  onChange={(e) => setGrade(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-100 rounded-2xl p-4 text-slate-700 focus:ring-2 focus:ring-indigo-500 transition-all outline-none font-bold text-xs"
                  placeholder="예: 중1, 고2-A"
                />
              </div>
              <button 
                type="submit"
                disabled={loading}
                className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-black py-4 rounded-2xl shadow-lg shadow-indigo-100 transition-all flex items-center justify-center gap-2 disabled:bg-slate-300 uppercase tracking-tighter text-[10px]"
              >
                {loading ? <Loader2 size={20} className="animate-spin" /> : 'Create Student'}
              </button>
            </form>
          </div>
        </div>

        {/* 오른쪽: 학생 목록 & 학년 관리 툴바 */}
        <div className="lg:col-span-2 space-y-6">
          
          <div className="space-y-4">
            
            {/* 검색창 */}
            <div className="relative">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
              <input 
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full bg-white border border-slate-200 rounded-[24px] py-4 pl-12 pr-4 text-slate-700 focus:ring-2 focus:ring-indigo-500 outline-none transition-all font-bold shadow-sm text-sm"
                placeholder="이름 또는 학년 검색..."
              />
            </div>

            {/* 학년 필터 버튼들 */}
            <div className="flex flex-wrap gap-2">
              {gradeButtons.map((g) => (
                <button
                  key={g}
                  onClick={() => setSelectedGradeFilter(g)}
                  className={`px-5 py-2.5 rounded-xl text-[11px] font-black uppercase tracking-widest transition-all border ${
                    selectedGradeFilter === g 
                    ? 'bg-indigo-600 text-white border-indigo-600 shadow-md scale-105' 
                    : 'bg-white text-slate-400 border-slate-100 hover:border-indigo-200 hover:text-indigo-600'
                  }`}
                >
                  {g}
                </button>
              ))}
            </div>

            {/* 🌟 학년 일괄 진급 & 일괄 폴더 권한 & 선택 변경 모드 툴바 */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsPromoteModalOpen(true)}
                  className="flex items-center gap-2 px-4 py-2.5 bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-700 hover:to-violet-700 text-white rounded-2xl font-black text-xs shadow-md shadow-indigo-100 transition-all hover:scale-[1.02] active:scale-[0.98]"
                >
                  <Sparkles size={14} />
                  전체 1학년 일괄 진급
                </button>

                {/* 🌟 [오라버니 요청] 신규 일괄 폴더 권한 관리 버튼 */}
                <button
                  type="button"
                  onClick={openBatchFolderModal}
                  className="flex items-center gap-2 px-4 py-2.5 bg-gradient-to-r from-violet-600 to-fuchsia-600 hover:from-violet-700 hover:to-fuchsia-700 text-white rounded-2xl font-black text-xs shadow-md shadow-violet-100 transition-all hover:scale-[1.02] active:scale-[0.98] cursor-pointer"
                  title="원하는 학년/학생들에게 특정 폴더 접근 권한을 한 번에 일괄 부여합니다."
                >
                  <FolderLock size={14} />
                  폴더 권한
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  const nextState = !isSelectMode;
                  setIsSelectMode(nextState);
                  if (!nextState) setSelectedStudentIds(new Set());
                }}
                className={`flex items-center gap-1.5 px-4 py-2.5 rounded-2xl font-black text-xs transition-all border ${
                  isSelectMode
                    ? 'bg-slate-900 text-white border-slate-900 shadow-md'
                    : 'bg-white text-slate-600 border-slate-200 hover:border-indigo-300 hover:text-indigo-600 shadow-2xs'
                }`}
              >
                <CheckSquare size={14} />
                {isSelectMode ? '선택 모드 닫기' : '선택 변경 모드'}
              </button>
            </div>

            {/* 🌟 선택 모드 활성화 시 나타나는 플로팅 액션바 */}
            {isSelectMode && (
              <div className="bg-indigo-50/90 border border-indigo-200 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3 animate-in fade-in duration-200 shadow-xs">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={handleSelectAllFiltered}
                    className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-indigo-200 rounded-xl text-xs font-black text-indigo-700 hover:bg-indigo-100 transition-all shadow-2xs"
                  >
                    {isAllFilteredSelected ? <CheckSquare size={14} /> : <Square size={14} />}
                    {isAllFilteredSelected ? '전체 해제' : '현재 목록 전체 선택'}
                  </button>
                  <span className="text-xs font-bold text-slate-700">
                    선택: <strong className="text-indigo-600 font-black">{selectedStudentIds.size}명</strong> / {filteredAndSortedStudents.length}명
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={selectedStudentIds.size === 0}
                    onClick={() => {
                      setTargetGradeValue('');
                      setIsTargetGradeModalOpen(true);
                    }}
                    className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 text-white font-black text-xs rounded-xl shadow-md shadow-indigo-100 transition-all flex items-center gap-1.5"
                  >
                    <Edit2 size={13} />
                    선택한 {selectedStudentIds.size}명 학년 변경
                  </button>
                </div>
              </div>
            )}

          </div>

          {fetching ? (
            <div className="flex flex-col items-center justify-center py-24 text-slate-300">
              <Loader2 size={40} className="animate-spin mb-4" />
              <p className="font-black italic uppercase tracking-widest text-xs">Syncing with Supabase...</p>
            </div>
          ) : filteredAndSortedStudents.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredAndSortedStudents.map((student) => {
                const isSelected = selectedStudentIds.has(student.id);

                return (
                  <div 
                    key={student.id} 
                    onClick={() => {
                      if (isSelectMode) toggleSelectStudent(student.id);
                    }}
                    className={`group bg-white border rounded-[32px] p-6 transition-all duration-300 relative ${
                      isSelectMode ? 'cursor-pointer' : ''
                    } ${
                      isSelected 
                        ? 'border-indigo-500 ring-2 ring-indigo-200 bg-indigo-50/20 shadow-md' 
                        : 'border-slate-100 hover:border-indigo-300 hover:shadow-2xl hover:shadow-indigo-100/50'
                    }`}
                  >
                    
                    {/* 선택 모드 체크박스 (좌측 상단 오버레이) */}
                    {isSelectMode && (
                      <div className="absolute top-5 left-5 z-10">
                        {isSelected ? (
                          <CheckSquare size={22} className="text-indigo-600 drop-shadow-xs" />
                        ) : (
                          <Square size={22} className="text-slate-300 hover:text-indigo-400 bg-white rounded" />
                        )}
                      </div>
                    )}

                    <div className="flex justify-between items-start mb-4">
                      <div className={`w-14 h-14 bg-slate-50 rounded-2xl flex items-center justify-center text-slate-400 group-hover:bg-indigo-600 group-hover:text-white group-hover:rotate-6 transition-all duration-300 shadow-sm relative overflow-hidden ${
                        isSelectMode ? 'ml-7' : ''
                      }`}>
                        <GraduationCap size={28} />
                        {!student.is_unlocked && (
                          <div className="absolute inset-0 bg-rose-500/80 flex items-center justify-center text-white group-hover:rotate-0 transition-transform">
                            <Lock size={18} />
                          </div>
                        )}
                      </div>
                      
                      <div className="flex gap-2 items-center" onClick={(e) => e.stopPropagation()}>
                        <button 
                          onClick={() => openLockModal(student)}
                          className="p-2.5 rounded-xl bg-white text-slate-400 border border-slate-100 hover:border-indigo-300 hover:text-indigo-600 shadow-sm transition-all"
                          title="회차별 권한 설정"
                        >
                          <Settings2 size={18} />
                        </button>

                        <button 
                          onClick={() => toggleStudentLock(student)}
                          className={`p-2.5 rounded-xl transition-all flex items-center gap-1.5 font-black text-[10px] uppercase tracking-tighter border shadow-sm ${
                            student.is_unlocked 
                            ? 'bg-emerald-50 text-emerald-600 border-emerald-100 hover:bg-emerald-100' 
                            : 'bg-rose-50 text-rose-600 border-rose-100 hover:bg-rose-100'
                          }`}
                        >
                          {student.is_unlocked ? <Unlock size={14} /> : <Lock size={14} />}
                          {student.is_unlocked ? 'OPEN' : 'LOCKED'}
                        </button>

                        <button 
                          onClick={() => handleCopyLink(student.id)}
                          className={`p-2.5 rounded-xl transition-all border shadow-sm ${
                            copiedId === student.id 
                            ? 'bg-emerald-500 text-white border-emerald-400' 
                            : 'bg-white text-slate-400 border-slate-100 hover:border-indigo-200 hover:text-indigo-600'
                          }`}
                        >
                          {copiedId === student.id ? <Check size={14} /> : <Copy size={14} />}
                        </button>

                        <button 
                          onClick={() => handleDeleteStudent(student)}
                          className="p-2 text-slate-200 hover:text-rose-500 transition-all transform hover:scale-110"
                        >
                          <Trash2 size={20} />
                        </button>
                      </div>
                    </div>

                    <div className="mb-4">
                      {/* 🌟 학년 표시 배지 (클릭 시 개별 빠른 학년 변경) */}
                      <div className="flex items-center gap-2 mb-1" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => {
                            setQuickGradeStudent(student);
                            setQuickGradeValue(student.grade);
                          }}
                          className="group/badge inline-flex items-center gap-1 text-[11px] font-black text-indigo-600 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200/60 px-2.5 py-0.5 rounded-lg uppercase tracking-wider transition-all"
                          title="클릭하여 학년 변경"
                        >
                          <span>{student.grade}</span>
                          <Edit2 size={11} className="opacity-40 group-hover/badge:opacity-100 text-indigo-500 transition-opacity ml-0.5" />
                        </button>
                      </div>

                      <h3 className="text-xl font-black text-slate-800 tracking-tighter leading-tight mb-3">{student.name}</h3>

                      {/* 비번 배지 & 성적 리포트 버튼 */}
                      <div className="flex items-center gap-2">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setPwdStudent(student);
                            setNewPwd(student.password && !student.password.startsWith('$2') ? student.password : '');
                          }}
                          className="flex items-center gap-1.5 px-3 py-1.5 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-xl text-amber-700 font-black text-xs transition-all"
                          title="비번 변경"
                        >
                          <KeyRound size={13} />
                          {student.password 
                            ? (student.password.startsWith('$2') ? '🔒 암호화' : student.password) 
                            : '배정 중...'}
                        </button>

                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setPerformanceStudent(student);
                          }}
                          className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200/80 rounded-xl text-indigo-700 font-black text-xs transition-all shadow-xs hover:shadow-indigo-100 cursor-pointer"
                          title="학생 누적 시험 성적 리포트 및 추이 확인"
                        >
                          <BarChart3 size={13} />
                          <span>성적 리포트</span>
                        </button>

                        {onOpenStudentAnalytics && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenStudentAnalytics(student.id);
                            }}
                            className="flex items-center gap-1 px-2.5 py-1.5 bg-purple-50 hover:bg-purple-100 border border-purple-200/80 rounded-xl text-purple-700 font-black text-xs transition-all cursor-pointer"
                            title="학생별 교재 및 학습지 바로가기"
                          >
                            <span>교재·학습지</span>
                          </button>
                        )}
                      </div>
                    </div>
                    
                    <button 
                      onClick={(e) => {
                        e.stopPropagation();
                        window.open(`/student/${student.id}`, '_blank');
                      }}
                      className="w-full bg-slate-50 group-hover:bg-indigo-600 text-slate-500 group-hover:text-white font-black py-3.5 rounded-2xl flex items-center justify-center gap-2 transition-all shadow-sm text-xs"
                    >
                      VIEW REPLAY <ExternalLink size={14} />
                    </button>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="bg-slate-50 border-2 border-dashed border-slate-200 rounded-[40px] py-32 flex flex-col items-center justify-center text-slate-300">
              <Users size={60} className="mb-4 opacity-10" />
              <p className="font-black italic uppercase tracking-widest text-sm">No Student Found</p>
              <button
                type="button"
                onClick={() => fetchStudents(0)}
                disabled={fetching}
                className="mt-4 flex items-center gap-2 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black rounded-xl shadow-md shadow-indigo-100 transition-all cursor-pointer active:scale-95 disabled:opacity-50"
              >
                <RefreshCw size={14} className={fetching ? 'animate-spin' : ''} />
                학생 목록 다시 불러오기
              </button>
            </div>
          )}
        </div>
      </div>

      {/* 🌟 [신규] 학생별 누적 성적 및 추이 리포트 모달 */}
      <StudentPerformanceModal
        isOpen={!!performanceStudent}
        onClose={() => setPerformanceStudent(null)}
        student={performanceStudent}
      />
    </div>
  );
}

function Loader2({ size, className }: { size: number, className?: string }) {
  return <LoaderIcon size={size} className={className} />;
}
