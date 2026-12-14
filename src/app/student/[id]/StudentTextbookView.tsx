'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookMarked,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Eye,
  FileText,
  Layers,
  Loader2,
  Sparkles,
} from 'lucide-react';
import { PublishedTextbook, PublishedTextbookItem, TextbookAssignment } from '@/lib/textbookPublishTypes';
import { TextbookUnit } from '@/lib/textbookTypes';
import { getUnitShortDepthLabel } from '@/lib/textbookTreeUtils';
import DriveHtmlIframe from '@/components/DriveHtmlIframe';

type AssignedPublishedTextbook = PublishedTextbook & {
  assignment?: TextbookAssignment;
};

interface StudentTextbookViewProps {
  studentId?: string;
  studentName?: string;
  studentGrade?: string;
}

export default function StudentTextbookView({
  studentId,
}: StudentTextbookViewProps) {
  const [books, setBooks] = useState<AssignedPublishedTextbook[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [selectedBookId, setSelectedBookId] = useState<string | null>(null);
  const [selectedUnitId, setSelectedUnitId] = useState<string | null>(null);
  const [collapsedUnits, setCollapsedUnits] = useState<Set<string>>(new Set());

  // 문항 열람기 상태
  const [selectedItem, setSelectedItem] = useState<PublishedTextbookItem | null>(null);
  const [contentTab, setContentTab] = useState<'problem' | 'solution'>('solution');
  const [contentData, setContentData] = useState<string | null>(null);
  const [contentLoading, setContentLoading] = useState<boolean>(false);

  useEffect(() => {
    if (!studentId) return;
    let cancelled = false;
    setLoading(true);
    fetch(`/api/textbook/publish?studentId=${encodeURIComponent(studentId)}`)
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return;
        if (data?.success && Array.isArray(data.textbooks)) {
          setBooks(data.textbooks);
        } else {
          setBooks([]);
        }
      })
      .catch((err) => {
        console.error('Failed to load assigned textbooks:', err);
        if (!cancelled) setBooks([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [studentId]);

  const activeBook = useMemo(() => {
    if (!selectedBookId) return null;
    return books.find((b) => b.id === selectedBookId) || null;
  }, [books, selectedBookId]);

  // 교재 선택 시 문항이 들어있는 첫 번째 단원 자동 선택
  function findFirstUnitWithItems(units: TextbookUnit[], items: PublishedTextbookItem[]): TextbookUnit | null {
    const unitHasDirect = new Set(items.map((i) => i.unit_id));
    for (const u of units) {
      if (unitHasDirect.has(u.id)) return u;
      if (u.children?.length) {
        const found = findFirstUnitWithItems(u.children, items);
        if (found) return found;
      }
    }
    return units[0] || null;
  }

  const handleOpenBook = (book: AssignedPublishedTextbook) => {
    setSelectedBookId(book.id);
    const firstUnit = findFirstUnitWithItems(book.units || [], book.items || []);
    setSelectedUnitId(firstUnit?.id || null);
    setSelectedItem(null);
    setContentData(null);
    setCollapsedUnits(new Set());
  };

  const activeUnitItems = useMemo(() => {
    if (!activeBook || !selectedUnitId) return [];
    return (activeBook.items || [])
      .filter((i) => i.unit_id === selectedUnitId)
      .sort((a, b) => (a.order_index || 0) - (b.order_index || 0));
  }, [activeBook, selectedUnitId]);

  useEffect(() => {
    if (activeUnitItems.length > 0) {
      setSelectedItem(activeUnitItems[0]);
      setContentTab(activeUnitItems[0].question_image_drive_id ? 'problem' : 'solution');
    } else {
      setSelectedItem(null);
      setContentData(null);
    }
  }, [selectedUnitId, activeBook?.id]);

  // 문항 HTML/이미지 로드
  useEffect(() => {
    if (!selectedItem) return;
    let cancelled = false;
    const isProblemImg = contentTab === 'problem' && Boolean(selectedItem.question_image_drive_id);
    const targetDriveId = isProblemImg
      ? selectedItem.question_image_drive_id!
      : selectedItem.drive_id;
    const type = isProblemImg ? 'image' : 'html';

    setContentLoading(true);
    setContentData(null);
    fetch(`/api/drive/library/file?fileId=${encodeURIComponent(targetDriveId)}&type=${type}`)
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return;
        if (data?.success && data.data) {
          setContentData(data.data);
        }
      })
      .catch((err) => console.error('Textbook file load error:', err))
      .finally(() => {
        if (!cancelled) setContentLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedItem, contentTab]);

  // 단원별 문항 수 맵
  const unitDirectCountMap = useMemo(() => {
    const map = new Map<string, number>();
    if (!activeBook) return map;
    for (const item of activeBook.items || []) {
      map.set(item.unit_id, (map.get(item.unit_id) || 0) + 1);
    }
    return map;
  }, [activeBook]);

  const renderUnitNav = (units: TextbookUnit[]) => {
    return (
      <div className="space-y-1">
        {units.map((u) => {
          const isCollapsed = collapsedUnits.has(u.id);
          const isActive = selectedUnitId === u.id;
          const directCount = unitDirectCountMap.get(u.id) || 0;
          const hasChildren = u.children && u.children.length > 0;

          return (
            <div key={u.id} className="space-y-1">
              <div
                onClick={() => setSelectedUnitId(u.id)}
                className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl cursor-pointer transition-all text-xs ${
                  isActive
                    ? 'bg-emerald-600 text-white font-black shadow-lg shadow-emerald-600/30'
                    : 'bg-white/5 hover:bg-white/10 text-slate-300 font-bold border border-white/5'
                }`}
              >
                <div className="flex items-center gap-1.5 min-w-0 flex-1">
                  {hasChildren ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setCollapsedUnits((prev) => {
                          const next = new Set(prev);
                          if (next.has(u.id)) next.delete(u.id);
                          else next.add(u.id);
                          return next;
                        });
                      }}
                      className="p-0.5 text-slate-400 hover:text-white shrink-0"
                    >
                      {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                    </button>
                  ) : (
                    <span className="w-4 shrink-0" />
                  )}
                  <span
                    className={`text-[10px] px-1.5 py-0.5 rounded font-black shrink-0 ${
                      isActive ? 'bg-white/20 text-white' : 'bg-white/10 text-emerald-300'
                    }`}
                  >
                    {getUnitShortDepthLabel(u.depth)}·{u.code}
                  </span>
                  <span className="truncate">{u.name}</span>
                </div>
                {directCount > 0 && (
                  <span
                    className={`text-[10px] font-black px-1.5 py-0.5 rounded shrink-0 ${
                      isActive ? 'bg-white/20 text-white' : 'bg-black/30 text-slate-400'
                    }`}
                  >
                    {directCount}
                  </span>
                )}
              </div>

              {hasChildren && !isCollapsed && (
                <div className="pl-3 border-l border-white/10 ml-3">
                  {renderUnitNav(u.children)}
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  if (loading) {
    return (
      <div className="py-24 flex flex-col items-center justify-center gap-4 bg-white/5 border border-white/10 rounded-[48px]">
        <Loader2 className="animate-spin text-emerald-400" size={44} />
        <p className="text-slate-400 font-bold text-sm">배정된 교재를 불러오는 중...</p>
      </div>
    );
  }

  // ── 1. 배정된 교재 카드 목록 ──
  if (!activeBook) {
    if (books.length === 0) {
      return (
        <div className="py-24 flex flex-col items-center justify-center gap-4 bg-white/5 border border-dashed border-white/10 rounded-[48px] text-center px-6">
          <div className="w-16 h-16 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
            <BookMarked size={32} />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-2xl font-black text-white">배정된 내 교재가 아직 없습니다</h2>
            <p className="text-slate-400 text-xs font-bold">
              선생님이 교재를 배정해 주시면 이곳에서 단원별로 바로 학습할 수 있습니다.
            </p>
          </div>
        </div>
      );
    }

    return (
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 pb-16">
        {books.map((book) => (
          <div
            key={book.id}
            onClick={() => handleOpenBook(book)}
            className="bg-white/5 hover:bg-emerald-600/20 border border-white/10 hover:border-emerald-400/50 rounded-[40px] p-8 cursor-pointer transition-all group flex flex-col justify-between min-h-[240px] shadow-2xl"
          >
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="w-12 h-12 rounded-2xl bg-emerald-500/20 border border-emerald-500/30 text-emerald-300 flex items-center justify-center">
                  <BookOpen size={24} />
                </div>
                <span className="text-[11px] font-black px-2.5 py-1 rounded-full bg-white/10 text-emerald-300 border border-emerald-500/30">
                  {book.items?.length || 0}문항 수록
                </span>
              </div>

              <div>
                <h3 className="text-2xl font-black text-white group-hover:text-emerald-200 transition-colors leading-snug">
                  {book.title}
                </h3>
                {book.description && (
                  <p className="text-xs text-slate-400 mt-1.5 line-clamp-2">{book.description}</p>
                )}
              </div>
            </div>

            <div className="pt-5 mt-5 border-t border-white/10 flex items-center justify-between text-xs font-bold text-slate-400">
              <span>{book.units?.length || 0}개 대단원</span>
              <span className="text-emerald-300 group-hover:translate-x-1 transition-transform font-black">
                교재 펼치기 →
              </span>
            </div>
          </div>
        ))}
      </div>
    );
  }

  // ── 2. 선택된 교재 단원 탐색 & 문항 열람기 ──
  return (
    <div className="space-y-5 pb-12">
      {/* 상단 교재 헤더 */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white/5 border border-white/10 rounded-3xl p-4">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => {
              setSelectedBookId(null);
              setSelectedUnitId(null);
              setSelectedItem(null);
            }}
            className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-emerald-600 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
          >
            <ArrowLeft size={15} />
            <span>내 교재 목록</span>
          </button>
          <div className="min-w-0">
            <h2 className="text-lg font-black text-white truncate">{activeBook.title}</h2>
            <p className="text-[11px] text-slate-400">
              {activeBook.units?.length || 0}개 대단원 · 총 {activeBook.items?.length || 0}문항
            </p>
          </div>
        </div>

        {selectedItem && (
          <div className="flex items-center bg-black/40 p-1 rounded-2xl border border-white/10 shrink-0 self-start sm:self-auto">
            {selectedItem.question_image_drive_id && (
              <button
                type="button"
                onClick={() => setContentTab('problem')}
                className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer ${
                  contentTab === 'problem'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                문제 보기
              </button>
            )}
            <button
              type="button"
              onClick={() => setContentTab('solution')}
              className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer ${
                contentTab === 'solution'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              해설 / 풀이
            </button>
          </div>
        )}
      </div>

      {/* 본문 2분할: 좌측 목차 트리 + 우측 문항 선택 & 뷰어 */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-4 bg-white/5 border border-white/10 rounded-3xl p-4 space-y-3 max-h-[75vh] overflow-y-auto">
          <div className="text-xs font-black text-emerald-300 flex items-center gap-1.5 pb-2 border-b border-white/10">
            <Layers size={14} />
            <span>교재 단원 목차</span>
          </div>
          {activeBook.units?.length > 0 ? (
            renderUnitNav(activeBook.units)
          ) : (
            <p className="text-xs text-slate-500 py-6 text-center">단원이 없습니다.</p>
          )}
        </div>

        <div className="lg:col-span-8 space-y-4">
          {/* 선택된 단원의 문항 번호 버튼 그리드 */}
          <div className="bg-white/5 border border-white/10 rounded-3xl p-4 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-black text-slate-300 flex items-center gap-1.5">
                <Sparkles size={14} className="text-emerald-400" />
                <span>단원 수록 문항 ({activeUnitItems.length}문제)</span>
              </span>
              {selectedItem?.source_book_name && (
                <span className="text-[10px] font-bold text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded-md">
                  출처: {selectedItem.source_book_name}
                </span>
              )}
            </div>

            {activeUnitItems.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-500">
                이 단원에는 직접 수록된 문항이 없습니다. 하위 단원을 선택해 주세요.
              </div>
            ) : (
              <div className="grid grid-cols-4 sm:grid-cols-8 gap-2">
                {activeUnitItems.map((item, idx) => {
                  const isCurrent = selectedItem?.id === item.id;
                  const label = item.question_number
                    ? `${item.question_number}번`
                    : item.name.replace(/\.html?$/i, '');
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSelectedItem(item)}
                      className={`py-2 px-2 rounded-xl text-xs font-black truncate transition-all cursor-pointer border ${
                        isCurrent
                          ? 'bg-emerald-600 text-white border-emerald-400 shadow-lg shadow-emerald-600/30'
                          : 'bg-white/5 text-slate-300 border-white/10 hover:bg-white/10'
                      }`}
                      title={item.name}
                    >
                      {label || `${idx + 1}`}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* 문항/해설 뷰어 */}
          <div className="bg-white/5 border border-white/10 rounded-[36px] overflow-hidden min-h-[600px] relative flex items-center justify-center p-4">
            {contentLoading && (
              <div className="absolute inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center z-20">
                <Loader2 className="animate-spin text-emerald-400" size={40} />
              </div>
            )}

            {contentData ? (
              contentTab === 'problem' && selectedItem?.question_image_drive_id ? (
                <img
                  src={contentData}
                  alt={selectedItem.name}
                  className="max-w-full max-h-[70vh] object-contain rounded-2xl"
                />
              ) : (
                <DriveHtmlIframe
                  srcDoc={contentData}
                  title={selectedItem?.name || '교재 문항'}
                  className="w-full h-[650px] border-0 rounded-2xl bg-white"
                />
              )
            ) : (
              !contentLoading && (
                <div className="text-center space-y-2 text-slate-500 py-16">
                  <FileText size={40} className="mx-auto opacity-30" />
                  <p className="text-xs font-bold">
                    좌측 목차에서 단원을 선택하고 위에서 문항을 클릭하세요.
                  </p>
                </div>
              )
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
