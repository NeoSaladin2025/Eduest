'use client';

import React, { useState, useEffect } from 'react';
import {
  X,
  Lock,
  Eye,
  Edit3,
  ChevronDown,
  ChevronRight,
  Check,
  Sparkles,
  ShieldAlert,
  SlidersHorizontal,
} from 'lucide-react';
import {
  ALL_TEACHER_MENU_IDS,
  MENU_PERMISSION_TREE,
  getGroupPermissionState,
  resolveTeacherPermissions,
  type MenuPermissionLevel,
  type SparseTeacherPermissions,
  type TeacherMenuId,
  type TeacherMenuPermissionMap,
} from '@/lib/teacherPermissions';

interface TeacherPermissionModalProps {
  isOpen: boolean;
  onClose: () => void;
  teacher: {
    id: string;
    name: string;
    login_id: string;
  } | null;
  initialSparsePermissions?: SparseTeacherPermissions;
  onSaved: (
    managerId: string,
    savedSparse: SparseTeacherPermissions,
    resolved: TeacherMenuPermissionMap
  ) => void;
}

export default function TeacherPermissionModal({
  isOpen,
  onClose,
  teacher,
  initialSparsePermissions,
  onSaved,
}: TeacherPermissionModalProps) {
  const [draftMap, setDraftMap] = useState<TeacherMenuPermissionMap>(() =>
    resolveTeacherPermissions(initialSparsePermissions, false)
  );
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({
    group_students: true,
    group_classes: true,
    group_exams: true,
    group_content: true,
  });
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen && teacher) {
      setDraftMap(resolveTeacherPermissions(initialSparsePermissions, false));
      setErrorMsg(null);
      setExpandedGroups({
        group_students: true,
        group_classes: true,
        group_exams: true,
        group_content: true,
      });
    }
  }, [isOpen, teacher, initialSparsePermissions]);

  if (!isOpen || !teacher) return null;

  const setSingleMenuLevel = (menuId: TeacherMenuId, level: MenuPermissionLevel) => {
    setDraftMap((prev) => ({
      ...prev,
      [menuId]: level,
    }));
  };

  const setGroupMenuLevel = (childrenIds: TeacherMenuId[], level: MenuPermissionLevel) => {
    setDraftMap((prev) => {
      const next = { ...prev };
      for (const id of childrenIds) {
        next[id] = level;
      }
      return next;
    });
  };

  const applyAllPreset = (level: MenuPermissionLevel) => {
    const next = {} as TeacherMenuPermissionMap;
    for (const id of ALL_TEACHER_MENU_IDS) {
      next[id] = level;
    }
    setDraftMap(next);
  };

  const toggleGroupExpand = (groupId: string) => {
    setExpandedGroups((prev) => ({
      ...prev,
      [groupId]: !prev[groupId],
    }));
  };

  const handleSave = async () => {
    try {
      setSaving(true);
      setErrorMsg(null);
      const res = await fetch('/api/teachers/permissions', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          managerId: teacher.id,
          permissions: draftMap,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || '권한 저장에 실패했습니다.');
        return;
      }
      onSaved(teacher.id, data.sparsePermissions || {}, data.permissions || draftMap);
      onClose();
    } catch (e) {
      console.error('Failed to save permissions:', e);
      setErrorMsg('권한 저장 중 네트워크 오류가 발생했습니다.');
    } finally {
      setSaving(false);
    }
  };

  const counts = ALL_TEACHER_MENU_IDS.reduce(
    (acc, id) => {
      acc[draftMap[id]] += 1;
      return acc;
    },
    { none: 0, read: 0, write: 0 }
  );

  const renderLevelButtons = (
    currentLevel: MenuPermissionLevel | 'custom',
    onSelect: (level: MenuPermissionLevel) => void,
    showCustomBadge: boolean = false
  ) => {
    return (
      <div className="flex items-center flex-wrap gap-1.5 justify-end">
        <button
          type="button"
          onClick={() => onSelect('none')}
          className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition-all flex items-center gap-1 cursor-pointer ${
            currentLevel === 'none'
              ? 'bg-rose-600 text-white border-rose-600 shadow-xs font-black'
              : 'bg-white text-slate-600 border-slate-200 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200'
          }`}
        >
          <span
            className={`w-2 h-2 rounded-full ${
              currentLevel === 'none' ? 'bg-white' : 'bg-slate-300'
            }`}
          />
          <span>접근불가(안보임)</span>
        </button>

        <button
          type="button"
          onClick={() => onSelect('read')}
          className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition-all flex items-center gap-1 cursor-pointer ${
            currentLevel === 'read'
              ? 'bg-sky-600 text-white border-sky-600 shadow-xs font-black'
              : 'bg-white text-slate-600 border-slate-200 hover:bg-sky-50 hover:text-sky-700 hover:border-sky-200'
          }`}
        >
          <span
            className={`w-2 h-2 rounded-full ${
              currentLevel === 'read' ? 'bg-white' : 'bg-slate-300'
            }`}
          />
          <span>읽기</span>
        </button>

        <button
          type="button"
          onClick={() => onSelect('write')}
          className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition-all flex items-center gap-1 cursor-pointer ${
            currentLevel === 'write'
              ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs font-black'
              : 'bg-white text-slate-600 border-slate-200 hover:bg-indigo-50 hover:text-indigo-700 hover:border-indigo-200'
          }`}
        >
          <span
            className={`w-2 h-2 rounded-full ${
              currentLevel === 'write' ? 'bg-white' : 'bg-slate-300'
            }`}
          />
          <span>읽고쓰기</span>
        </button>

        {showCustomBadge && currentLevel === 'custom' && (
          <span
            className="px-2.5 py-1.5 rounded-xl text-[11px] font-black bg-gradient-to-r from-violet-600 to-amber-500 text-white shadow-xs flex items-center gap-1"
            title="하위 메뉴 권한이 개별 설정되어 있습니다"
          >
            <Sparkles size={11} />
            <span>커스텀</span>
          </span>
        )}
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-[170] flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs animate-in fade-in duration-150 select-none">
      <div className="bg-white w-full max-w-4xl rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]">
        {/* 헤더 */}
        <div className="px-7 py-5 bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-amber-400/15 border border-amber-400/30 flex items-center justify-center text-amber-300">
              <Lock size={20} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base md:text-lg font-black tracking-tight">
                  {teacher.name} 선생님 메뉴 권한 설정
                </h3>
                <span className="px-2 py-0.5 rounded-full bg-white/10 border border-white/15 text-[11px] font-mono text-indigo-200">
                  {teacher.login_id}
                </span>
              </div>
              <p className="text-xs text-slate-300 mt-0.5">
                메뉴별 접근 및 편집 권한을 설정합니다. (미설정 기본값: 읽기 전용)
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-white hover:bg-white/10 rounded-xl transition-all cursor-pointer"
            title="닫기"
          >
            <X size={20} />
          </button>
        </div>

        {/* 일괄 프리셋 툴바 */}
        <div className="px-7 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center flex-wrap gap-2">
            <span className="text-xs font-black text-slate-600 flex items-center gap-1.5 mr-1">
              <SlidersHorizontal size={13} className="text-indigo-600" />
              일괄 설정:
            </span>
            <button
              type="button"
              onClick={() => applyAllPreset('none')}
              className="px-3 py-1 rounded-xl bg-white hover:bg-rose-50 text-rose-700 border border-slate-200 hover:border-rose-300 text-[11px] font-bold transition-all cursor-pointer"
            >
              전체 접근불가
            </button>
            <button
              type="button"
              onClick={() => applyAllPreset('read')}
              className="px-3 py-1 rounded-xl bg-white hover:bg-sky-50 text-sky-700 border border-slate-200 hover:border-sky-300 text-[11px] font-bold transition-all cursor-pointer"
            >
              전체 읽기 (기본값)
            </button>
            <button
              type="button"
              onClick={() => applyAllPreset('write')}
              className="px-3 py-1 rounded-xl bg-white hover:bg-indigo-50 text-indigo-700 border border-slate-200 hover:border-indigo-300 text-[11px] font-bold transition-all cursor-pointer"
            >
              전체 읽고쓰기
            </button>
          </div>

          <div className="flex items-center gap-2 text-[11px] font-bold">
            <span className="px-2 py-0.5 rounded-lg bg-rose-50 text-rose-700 border border-rose-200">
              차단 {counts.none}
            </span>
            <span className="px-2 py-0.5 rounded-lg bg-sky-50 text-sky-700 border border-sky-200">
              읽기 {counts.read}
            </span>
            <span className="px-2 py-0.5 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-200">
              읽고쓰기 {counts.write}
            </span>
          </div>
        </div>

        {/* 아코디언 권한 테이블 */}
        <div className="flex-1 overflow-y-auto p-6 space-y-2.5 bg-white">
          {errorMsg && (
            <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold flex items-center gap-2">
              <ShieldAlert size={16} />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="border border-slate-200 rounded-2xl overflow-hidden shadow-2xs">
            <div className="bg-slate-100/80 border-b border-slate-200 px-5 py-2.5 flex items-center justify-between text-[11px] font-black text-slate-600 uppercase tracking-wider">
              <span>메뉴명 (상위 메뉴 변경 시 하위 메뉴 일괄 적용)</span>
              <span>권한 설정</span>
            </div>

            <div className="divide-y divide-slate-100">
              {MENU_PERMISSION_TREE.map((node) => {
                if (node.kind === 'single') {
                  const level = draftMap[node.id];
                  return (
                    <div
                      key={node.id}
                      className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-slate-50/70 transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-extrabold text-slate-900 flex items-center gap-2">
                          <span className="w-1.5 h-1.5 rounded-full bg-slate-400 shrink-0" />
                          <span>{node.label}</span>
                        </div>
                        <p className="text-[11px] text-slate-400 pl-3.5 mt-0.5 truncate">
                          {node.desc}
                        </p>
                      </div>
                      <div className="shrink-0">
                        {renderLevelButtons(level, (lvl) => setSingleMenuLevel(node.id, lvl))}
                      </div>
                    </div>
                  );
                }

                // 아코디언 그룹 노드
                const childrenIds = node.children.map((c) => c.id);
                const groupState = getGroupPermissionState(childrenIds, draftMap);
                const isExpanded = !!expandedGroups[node.id];

                return (
                  <div key={node.id} className="bg-white">
                    {/* 상위 그룹 행 */}
                    <div className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-slate-50/50 hover:bg-slate-100/60 transition-colors">
                      <button
                        type="button"
                        onClick={() => toggleGroupExpand(node.id)}
                        className="flex items-center gap-2 text-left cursor-pointer group min-w-0"
                      >
                        <span className="p-1 rounded-lg bg-white border border-slate-200 text-slate-500 group-hover:text-indigo-600 group-hover:border-indigo-200 transition-colors">
                          {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-black text-slate-900 flex items-center gap-2">
                            <span>{node.label}</span>
                            <span className="text-[10px] font-bold text-slate-400">
                              ({node.children.length}개 하위 메뉴)
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-400 truncate mt-0.5">{node.desc}</p>
                        </div>
                      </button>

                      <div className="shrink-0">
                        {renderLevelButtons(
                          groupState,
                          (lvl) => setGroupMenuLevel(childrenIds, lvl),
                          true
                        )}
                      </div>
                    </div>

                    {/* 하위 메뉴 목록 (아코디언) */}
                    {isExpanded && (
                      <div className="divide-y divide-slate-100 bg-white border-t border-slate-100">
                        {node.children.map((child) => {
                          const childLevel = draftMap[child.id];
                          return (
                            <div
                              key={child.id}
                              className="pl-11 pr-5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-indigo-50/20 transition-colors"
                            >
                              <div className="min-w-0 flex items-start gap-2">
                                <span className="text-slate-300 font-mono text-xs mt-0.5 select-none">
                                  └
                                </span>
                                <div className="min-w-0">
                                  <div className="text-xs font-bold text-slate-800">
                                    {child.label}
                                  </div>
                                  <p className="text-[10px] text-slate-400 truncate mt-0.5">
                                    {child.desc}
                                  </p>
                                </div>
                              </div>

                              <div className="shrink-0">
                                {renderLevelButtons(childLevel, (lvl) =>
                                  setSingleMenuLevel(child.id, lvl)
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="px-4 py-2.5 rounded-2xl bg-slate-50 border border-slate-200/80 text-[11px] text-slate-500 flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="flex items-center gap-1 font-bold text-slate-700">
              <ShieldAlert size={13} className="text-amber-500" />
              ‘선생님 관리’ 메뉴는 최고 관리자(SUPER_ADMIN) 전용으로 일반 선생님에게는 노출되지 않습니다.
            </span>
            <span className="flex items-center gap-1 text-slate-500">
              <Eye size={12} className="text-sky-600" />
              상단 통합 알림 버튼은 ‘테스트 출제 및 배정’ 권한을 따릅니다.
            </span>
          </div>
        </div>

        {/* 푸터 */}
        <div className="px-7 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="px-4 py-2.5 bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold text-xs rounded-xl transition-all cursor-pointer disabled:opacity-50"
          >
            취소
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs rounded-xl transition-all shadow-md shadow-indigo-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Check size={15} />
            <span>{saving ? '저장 중...' : '권한 저장하기'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
