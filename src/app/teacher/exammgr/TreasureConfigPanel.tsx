'use client';

import React, { useMemo } from 'react';
import { Clock } from 'lucide-react';
import { calculateRoundDuration, TimeAttackMode } from './treasureTypes';
import type { TreasureConfigState } from './useTreasureConfigState';

interface TreasureConfigPanelProps {
  state: TreasureConfigState;
  questionCount: number;
  baseDurationMin: number; // 0 = 무제한(자율)
  onChangeBaseDurationMin?: (nextMin: number) => void;
  showTwinOptions?: boolean;
  isTwinExamMode?: boolean;
  isHighOrMany?: boolean;
  headerTitle?: string;
  headerSubtitle?: string;
  renderDurationControl?: boolean;
  onToggleUnlimited?: (unlimited: boolean) => void;
}

export default function TreasureConfigPanel({
  state,
  questionCount,
  baseDurationMin,
  onChangeBaseDurationMin,
  showTwinOptions = false,
  isTwinExamMode = false,
  isHighOrMany,
  headerTitle = '보물회수 반복 & 타임어택 시스템',
  headerSubtitle = '오답을 자신의 것으로 완벽 정복할 때까지 N회차 반복 + 타임어택 단축 훈련',
  renderDurationControl = false,
  onToggleUnlimited,
}: TreasureConfigPanelProps) {
  const safeQuestionCount = Math.max(1, questionCount);
  const isUnlimited = baseDurationMin <= 0;
  const baseMin = isUnlimited ? 0 : Math.max(1, baseDurationMin);
  const perQMin = baseMin > 0 && questionCount > 0 ? +(baseMin / safeQuestionCount).toFixed(1) : 0;
  const recommendInstallment = isHighOrMany ?? questionCount >= 8;

  const installmentPreview = useMemo(
    () => state.computeInstallmentPreview(questionCount, baseMin),
    [state, questionCount, baseMin]
  );

  const updateBaseMinutes = (nextMin: number) => {
    const clamped = Math.max(1, Math.min(300, Math.round(nextMin)));
    onChangeBaseDurationMin?.(clamped);
    if (state.treasureEnabled && !state.installmentEnabled && state.treasureTimeMode === 'manual') {
      state.setTreasureManualDurations((prev) => {
        const next = [...prev];
        next[0] = clamped;
        return next;
      });
    }
  };

  const isManualActive = state.treasureTimeMode === 'manual' && baseMin > 0;
  const hasAnyPinnedStart = installmentPreview.sets.some((s) => s.isPinnedStart);

  const updateSetStartDuration = (setIdx: number, nextMin: number) => {
    const clamped = Math.max(1, Math.min(300, Math.round(nextMin)));
    state.setInstallmentSetStartDurations((prev) => ({ ...prev, [setIdx]: clamped }));
    if (state.treasureTimeMode === 'manual') {
      state.setInstallmentManualSetDurations((prev) => {
        if (!(setIdx in prev)) return prev;
        const copy = { ...prev };
        delete copy[setIdx];
        return copy;
      });
    }
  };

  const applyUniformStartToAllSets = (targetMin: number) => {
    const clamped = Math.max(1, Math.min(300, Math.round(targetMin)));
    const nextMap: Record<number, number> = {};
    installmentPreview.sets.forEach((s) => {
      nextMap[s.setIndex] = clamped;
    });
    state.setInstallmentSetStartDurations(nextMap);
    if (state.treasureTimeMode === 'manual') state.setInstallmentManualSetDurations({});
  };

  const applyRecallBonusToAllSets = (bonusPerRecall: number) => {
    const safeBonus = Math.max(0, Math.min(30, Math.round(bonusPerRecall)));
    const firstBase =
      installmentPreview.sets[0]?.effectiveStartMin || Math.max(1, state.installmentUniformStartInput);
    const nextMap: Record<number, number> = {};
    installmentPreview.sets.forEach((s) => {
      nextMap[s.setIndex] = Math.max(1, firstBase + s.recallCount * safeBonus);
    });
    state.setInstallmentSetStartDurations(nextMap);
    if (state.treasureTimeMode === 'manual') state.setInstallmentManualSetDurations({});
  };

  return (
    <div className="space-y-3">
      {renderDurationControl && (
        <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-bold text-slate-700 flex items-center gap-1">
              <Clock size={14} className="text-slate-500" />
              {!state.treasureEnabled
                ? '학습지 제한 시간'
                : state.installmentEnabled
                ? `전체 ${questionCount}문항 기준 시간 (할부 1바퀴 산출용)`
                : '1회차 기준 제한 시간'}
            </span>
            <span className="text-[11px] text-slate-400">
              권장: {Math.max(10, safeQuestionCount * 3)}분
            </span>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 p-1 bg-slate-100 rounded-2xl border border-slate-200">
              <button
                type="button"
                onClick={() => {
                  if (onToggleUnlimited) onToggleUnlimited(false);
                  else updateBaseMinutes(Math.max(10, safeQuestionCount * 3));
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  !isUnlimited
                    ? 'bg-white text-purple-700 shadow-xs font-black'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                ⏱️ 제한시간 설정
              </button>
              <button
                type="button"
                onClick={() => {
                  if (onToggleUnlimited) onToggleUnlimited(true);
                  else onChangeBaseDurationMin?.(0);
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  isUnlimited
                    ? 'bg-emerald-600 text-white shadow-xs font-black'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                ♾️ 시간제한 없음 (자율)
              </button>
            </div>

            {!isUnlimited && (
              <div className="flex items-center bg-white border border-slate-300 rounded-xl overflow-hidden shadow-2xs">
                <button
                  type="button"
                  onClick={() => updateBaseMinutes(Math.max(5, baseMin - 5))}
                  className="px-2.5 py-1.5 text-xs font-black text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
                >
                  -5분
                </button>
                <input
                  type="number"
                  min={1}
                  max={300}
                  value={baseMin}
                  onChange={(e) => updateBaseMinutes(parseInt(e.target.value, 10) || 1)}
                  className="w-14 text-center text-xs font-black text-slate-800 border-x border-slate-200 py-1 focus:outline-none focus:bg-purple-50/50"
                />
                <span className="text-[10px] font-bold text-slate-400 px-1">분</span>
                <button
                  type="button"
                  onClick={() => updateBaseMinutes(baseMin + 5)}
                  className="px-2.5 py-1.5 text-xs font-black text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
                >
                  +5분
                </button>
              </div>
            )}
          </div>

          {!isUnlimited && state.treasureEnabled && questionCount > 0 && (
            <div className="flex items-center gap-1 flex-wrap pt-0.5">
              <span className="text-[10px] font-bold text-slate-500 mr-0.5">문항당 빠른 설정:</span>
              {[2, 3, 4, 5].map((perM) => {
                const targetTotal = safeQuestionCount * perM;
                return (
                  <button
                    key={perM}
                    type="button"
                    onClick={() => updateBaseMinutes(targetTotal)}
                    className={`px-2 py-0.5 rounded-md text-[10px] font-bold border transition-colors cursor-pointer ${
                      baseMin === targetTotal
                        ? 'bg-purple-600 text-white border-purple-600'
                        : 'bg-white text-slate-600 border-slate-200 hover:border-purple-300 hover:text-purple-700'
                    }`}
                  >
                    {perM}분/문항 ({targetTotal}분)
                  </button>
                );
              })}
            </div>
          )}

          {state.treasureEnabled && (
            <div
              className={`rounded-xl px-3 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2 border ${
                baseMin === 0
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : state.installmentEnabled
                  ? 'bg-amber-50 border-amber-200 text-amber-950'
                  : 'bg-purple-50/70 border-purple-200 text-purple-950'
              }`}
            >
              {baseMin === 0 ? (
                <span className="font-bold">
                  ♾️ 현재 <strong>시간제한 없음(자율 학습)</strong> 모드입니다. 모든 회차·세트가 타이머 없이 진행됩니다.
                </span>
              ) : state.installmentEnabled ? (
                <>
                  <span>
                    💡 <strong>할부 시간 기준:</strong> 전체 <strong>{baseMin}분 ÷ {questionCount}문항 = 문항당 약 {perQMin}분</strong> 비율로 각 세트 <strong>1바퀴 시간</strong>이 자동 산출됩니다.
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-white border border-amber-300 font-black text-amber-900 text-[10.5px] shrink-0">
                    총 {installmentPreview.totalCourseRounds}바퀴 · 완주 누적 약 {installmentPreview.totalCourseMinutes}분
                  </span>
                </>
              ) : (
                <span>
                  💡 <strong>일괄 시간 기준:</strong> 1회차 <strong>{baseMin}분</strong> (문항당 약 {perQMin}분)에서 시작해 {state.treasureRounds}회차까지 타임어택이 적용됩니다.
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* 보물회수 반복 & 타임어택 & 할부 메인 박스 */}
      <div className="bg-gradient-to-br from-amber-50 via-yellow-50/40 to-amber-100/50 border-2 border-amber-300 rounded-2xl p-4 space-y-4 shadow-sm">
        <div className="flex items-center justify-between border-b border-amber-200/80 pb-2.5">
          <div className="flex items-center gap-2">
            <span className="w-7 h-7 rounded-lg bg-amber-500 text-slate-950 font-black flex items-center justify-center text-sm shadow-xs">
              💎
            </span>
            <div>
              <h4 className="text-xs font-black text-amber-950 flex items-center gap-1.5">
                <span>{headerTitle}</span>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-200 text-amber-900 font-extrabold border border-amber-300">
                  할부·기억소환
                </span>
              </h4>
              <p className="text-[11px] text-amber-800/80 font-medium">{headerSubtitle}</p>
            </div>
          </div>
          <label className="flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={state.treasureEnabled}
              onChange={(e) => state.setTreasureEnabled(e.target.checked)}
              className="w-4 h-4 text-amber-600 rounded border-amber-300 focus:ring-amber-500 cursor-pointer"
            />
            <span
              className={`text-xs font-black ${
                state.treasureEnabled ? 'text-amber-950' : 'text-slate-400'
              }`}
            >
              {state.treasureEnabled ? '보물회수 모드 ON' : '보물회수 OFF'}
            </span>
          </label>
        </div>

        {state.treasureEnabled && (
          <div className="space-y-3.5 animate-in fade-in duration-200">
            {/* 1. 템플릿(Preset) 선택 및 저장 바 */}
            <div className="bg-white/90 p-3 rounded-xl border border-amber-200 flex flex-wrap items-center justify-between gap-2 shadow-2xs">
              <div className="flex items-center gap-2 flex-1 min-w-[200px]">
                <span className="text-xs font-bold text-amber-900 shrink-0">📌 템플릿:</span>
                <select
                  value={state.selectedTemplateId}
                  onChange={(e) => {
                    const found = state.treasureTemplates.find((t) => t.id === e.target.value);
                    if (found) state.applyTreasureTemplate(found);
                  }}
                  className="flex-1 px-3 py-1.5 rounded-lg border border-amber-200 text-xs font-bold text-slate-800 bg-white focus:outline-none focus:border-amber-500"
                >
                  {state.treasureTemplates.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {tpl.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => state.setShowSaveTemplateModal(true)}
                  className="px-2.5 py-1.5 bg-amber-500 hover:bg-amber-600 text-white rounded-lg text-[11px] font-black transition-all shadow-xs cursor-pointer"
                >
                  + 새 템플릿 저장
                </button>
                {state.treasureTemplates.find((t) => t.id === state.selectedTemplateId)?.is_custom && (
                  <button
                    type="button"
                    onClick={() => state.deleteTreasureTemplate(state.selectedTemplateId)}
                    className="px-2 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 rounded-lg text-[11px] font-bold transition-all cursor-pointer"
                    title="현재 선택된 커스텀 템플릿 삭제"
                  >
                    삭제
                  </button>
                )}
              </div>
            </div>

            {state.showSaveTemplateModal && (
              <div className="bg-amber-100/90 border border-amber-300 p-3 rounded-xl flex items-center gap-2 animate-in fade-in">
                <input
                  type="text"
                  placeholder="새 템플릿 이름 (예: 지필대비 3회차 스파르타)"
                  value={state.newTemplateNameInput}
                  onChange={(e) => state.setNewTemplateNameInput(e.target.value)}
                  className="flex-1 px-3 py-1.5 rounded-lg bg-white border border-amber-300 text-xs font-bold focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => state.saveCurrentAsTemplate(state.newTemplateNameInput)}
                  className="px-3 py-1.5 bg-amber-600 text-white rounded-lg text-xs font-black hover:bg-amber-700 cursor-pointer"
                >
                  저장
                </button>
                <button
                  type="button"
                  onClick={() => state.setShowSaveTemplateModal(false)}
                  className="px-2 py-1.5 text-xs text-slate-500 hover:text-slate-800 font-bold cursor-pointer"
                >
                  취소
                </button>
              </div>
            )}

            {/* 1-5. 🧩 회수 방식 선택 (기존 일괄 vs 할부·누적 세트 분할) */}
            <div className="space-y-2">
              <label className="text-xs font-black text-amber-950 flex items-center justify-between">
                <span>🧩 보물회수 분할 방식 선택</span>
                {recommendInstallment && (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 font-black border border-rose-200">
                    문항 {questionCount}개 · 할부·누적 추천
                  </span>
                )}
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => state.setInstallmentEnabled(false)}
                  className={`p-3 rounded-xl border-2 text-left transition-all cursor-pointer ${
                    !state.installmentEnabled
                      ? 'border-amber-500 bg-white shadow-xs ring-1 ring-amber-400'
                      : 'border-amber-200/70 bg-white/60 hover:bg-white'
                  }`}
                >
                  <div className="text-xs font-black text-amber-950 flex items-center gap-1.5">
                    <span>📦 기존 일괄 회수 (전체 한 번에)</span>
                  </div>
                  <p className="text-[10px] text-slate-500 mt-1 leading-snug">
                    {questionCount > 0
                      ? `전체 ${questionCount}문항을 1회차~N회차까지 매번 통째로 반복합니다.`
                      : '담긴 전체 문항을 1회차~N회차까지 매번 통째로 반복합니다.'}
                  </p>
                  <p className="text-[10px] font-bold text-amber-800 mt-1.5 pt-1 border-t border-amber-100">
                    ⏱️ {baseMin > 0 ? `상단 ${baseMin}분 = 1회차 시간 → 이후 타임어택` : '전체 자율(무제한) 진행'}
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => state.setInstallmentEnabled(true)}
                  className={`p-3 rounded-xl border-2 text-left transition-all cursor-pointer relative ${
                    state.installmentEnabled
                      ? 'border-amber-500 bg-white shadow-xs ring-1 ring-amber-400'
                      : 'border-amber-200/70 bg-white/60 hover:bg-white'
                  }`}
                >
                  {recommendInstallment && (
                    <span className="absolute -top-2 right-3 px-2 py-0.5 rounded-full bg-gradient-to-r from-rose-500 to-amber-500 text-white text-[9px] font-black shadow-xs">
                      고등·대량 최적
                    </span>
                  )}
                  <div className="text-xs font-black text-amber-950 flex items-center gap-1.5">
                    <span>🧩 할부·누적 회수 (세트 분할 + 기억소환)</span>
                  </div>
                  <p className="text-[10px] text-slate-500 mt-1 leading-snug">
                    {state.installmentChunkSize}문항씩 쪼개 집중 회전 + 다음 세트에 이전 문제를 중복 없이 순환 투입
                  </p>
                  <p className="text-[10px] font-bold text-amber-800 mt-1.5 pt-1 border-t border-amber-100">
                    ⏱️{' '}
                    {baseMin > 0
                      ? questionCount > 0
                        ? `문항당 약 ${perQMin}분 × 세트 문항수 = 1바퀴 시간`
                        : '문항수 비례로 세트별 1바퀴 시간 자동 산출'
                      : '전체 자율(무제한) 진행'}
                  </p>
                </button>
              </div>
            </div>

            {/* 2. 회차/할부 설정 & 믹싱 옵션 */}
            {!state.installmentEnabled ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="bg-white/80 p-3 rounded-xl border border-amber-200 space-y-1.5">
                  <label className="text-xs font-black text-amber-950 flex items-center justify-between">
                    <span>🔁 회차 반복 설정 (무제한)</span>
                    <span className="text-[10px] text-amber-700 font-bold">상한선 없음</span>
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={1}
                      value={state.treasureRounds}
                      onChange={(e) =>
                        state.setTreasureRounds(Math.max(1, parseInt(e.target.value, 10) || 1))
                      }
                      className="w-20 px-3 py-1.5 rounded-lg border border-amber-300 text-xs font-black text-center focus:outline-none focus:border-amber-500 bg-white"
                    />
                    <span className="text-xs font-bold text-slate-600">회차 반복</span>
                    <div className="flex items-center gap-1 ml-auto">
                      {[2, 3, 4, 5].map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => state.setTreasureRounds(n)}
                          className={`px-2 py-1 rounded text-[10px] font-black transition-all cursor-pointer ${
                            state.treasureRounds === n
                              ? 'bg-amber-500 text-white shadow-xs'
                              : 'bg-amber-100/70 text-amber-800 hover:bg-amber-200'
                          }`}
                        >
                          {n}회
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="bg-white/80 p-3 rounded-xl border border-amber-200 flex items-center justify-between">
                  <div className="space-y-0.5">
                    <span className="text-xs font-black text-amber-950 flex items-center gap-1">
                      <span className="text-sm">🔀</span> 문항 무작위 믹싱
                    </span>
                    <p className="text-[10px] text-slate-500 font-medium">
                      회차마다 문제 순서를 섞어 외워서 풀기 방지
                    </p>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      checked={state.treasureShuffle}
                      onChange={(e) => state.setTreasureShuffle(e.target.checked)}
                      className="sr-only peer"
                    />
                    <div className="w-9 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-amber-500"></div>
                  </label>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {/* 2-A. 세트 크기 / 기본 바퀴수 / 문항 믹싱 */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div className="bg-white/90 p-3 rounded-xl border border-amber-200 space-y-2">
                    <label className="text-xs font-black text-amber-950 flex items-center justify-between">
                      <span>✂️ 세트당 문항 수</span>
                      <span className="text-[10px] text-amber-700 font-bold">
                        {questionCount > 0
                          ? `${Math.ceil(questionCount / Math.max(1, state.installmentChunkSize))}세트 분할`
                          : '세트 자동 분할'}
                      </span>
                    </label>
                    <div className="flex items-center gap-1 flex-wrap">
                      {[3, 4, 5, 6].map((sz) => (
                        <button
                          key={sz}
                          type="button"
                          onClick={() => {
                            state.setInstallmentChunkSize(sz);
                            state.setInstallmentSetRounds({});
                            state.setInstallmentSetStartDurations({});
                            state.setInstallmentManualSetDurations({});
                          }}
                          className={`px-2 py-1 rounded text-[11px] font-black cursor-pointer ${
                            state.installmentChunkSize === sz
                              ? 'bg-amber-500 text-white shadow-xs'
                              : 'bg-amber-100/70 text-amber-800 hover:bg-amber-200'
                          }`}
                        >
                          {sz}개
                        </button>
                      ))}
                      <input
                        type="number"
                        min={1}
                        max={Math.max(20, questionCount)}
                        value={state.installmentChunkSize}
                        onChange={(e) => {
                          const v = Math.max(1, parseInt(e.target.value, 10) || 5);
                          state.setInstallmentChunkSize(v);
                          state.setInstallmentSetRounds({});
                          state.setInstallmentSetStartDurations({});
                          state.setInstallmentManualSetDurations({});
                        }}
                        className="w-12 px-1.5 py-1 rounded border border-amber-300 text-center text-xs font-black bg-white ml-auto"
                      />
                    </div>
                  </div>

                  <div className="bg-white/90 p-3 rounded-xl border border-amber-200 space-y-2">
                    <label className="text-xs font-black text-amber-950 flex items-center justify-between">
                      <span>🔁 세트당 기본 바퀴</span>
                      <span className="text-[10px] text-amber-700 font-bold">디폴트 5바퀴</span>
                    </label>
                    <div className="flex items-center gap-1 flex-wrap">
                      {[3, 5, 7].map((rd) => (
                        <button
                          key={rd}
                          type="button"
                          onClick={() => state.setInstallmentDefaultRounds(rd)}
                          className={`px-2 py-1 rounded text-[11px] font-black cursor-pointer ${
                            state.installmentDefaultRounds === rd
                              ? 'bg-amber-500 text-white shadow-xs'
                              : 'bg-amber-100/70 text-amber-800 hover:bg-amber-200'
                          }`}
                        >
                          {rd}바퀴
                        </button>
                      ))}
                      <input
                        type="number"
                        min={1}
                        value={state.installmentDefaultRounds}
                        onChange={(e) =>
                          state.setInstallmentDefaultRounds(
                            Math.max(1, parseInt(e.target.value, 10) || 1)
                          )
                        }
                        className="w-12 px-1.5 py-1 rounded border border-amber-300 text-center text-xs font-black bg-white ml-auto"
                      />
                    </div>
                  </div>

                  <div className="bg-white/90 p-3 rounded-xl border border-amber-200 flex flex-col justify-between gap-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-black text-amber-950">🔀 바퀴별 셔플</span>
                      <label className="relative inline-flex items-center cursor-pointer">
                        <input
                          type="checkbox"
                          checked={state.treasureShuffle}
                          onChange={(e) => state.setTreasureShuffle(e.target.checked)}
                          className="sr-only peer"
                        />
                        <div className="w-8 h-4.5 bg-slate-200 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border after:rounded-full after:h-3.5 after:w-3.5 after:transition-all peer-checked:bg-amber-500"></div>
                      </label>
                    </div>
                    <label className="flex items-center gap-1.5 cursor-pointer select-none text-[10px] font-bold text-slate-600">
                      <input
                        type="checkbox"
                        checked={state.installmentShowRecallBadge}
                        onChange={(e) => state.setInstallmentShowRecallBadge(e.target.checked)}
                        className="rounded text-amber-600 w-3.5 h-3.5 cursor-pointer"
                      />
                      <span>💎 기억소환 뱃지 표시</span>
                    </label>
                  </div>
                </div>

                {/* 2-B. 세부 옵션 (리콜 추출 / 쌍둥이 처리 / 해금 규칙) */}
                <div
                  className={`grid grid-cols-1 ${
                    showTwinOptions ? 'md:grid-cols-3' : 'md:grid-cols-2'
                  } gap-2.5`}
                >
                  <div className="bg-white/90 p-3 rounded-xl border border-amber-200 space-y-1.5">
                    <span className="text-[11px] font-black text-amber-950 block">
                      🧠 이전 세트 리콜 추출
                    </span>
                    <div className="space-y-1">
                      <button
                        type="button"
                        onClick={() => state.setInstallmentRecallMode('per_set')}
                        className={`w-full px-2.5 py-1.5 rounded-lg border text-left text-[11px] font-bold flex items-center justify-between cursor-pointer ${
                          state.installmentRecallMode === 'per_set'
                            ? 'bg-amber-50 border-amber-500 text-amber-950'
                            : 'bg-slate-50 border-slate-200 text-slate-600'
                        }`}
                      >
                        <span>각 묶음별 1문항씩</span>
                        <span className="text-[9px] px-1.5 py-0.2 rounded bg-amber-500 text-white font-black">
                          기본 추천
                        </span>
                      </button>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => state.setInstallmentRecallMode('cumulative_pool')}
                          className={`flex-1 px-2.5 py-1.5 rounded-lg border text-left text-[11px] font-bold cursor-pointer ${
                            state.installmentRecallMode === 'cumulative_pool'
                              ? 'bg-amber-50 border-amber-500 text-amber-950'
                              : 'bg-slate-50 border-slate-200 text-slate-600'
                          }`}
                        >
                          이전 풀에서 고정 추출
                        </button>
                        {state.installmentRecallMode === 'cumulative_pool' && (
                          <input
                            type="number"
                            min={1}
                            max={5}
                            value={state.installmentRecallPoolCount}
                            onChange={(e) =>
                              state.setInstallmentRecallPoolCount(
                                Math.max(1, parseInt(e.target.value, 10) || 1)
                              )
                            }
                            className="w-11 px-1.5 py-1 rounded-lg border border-amber-400 text-center text-xs font-black bg-white"
                            title="바퀴당 추출 문항 수"
                          />
                        )}
                      </div>
                    </div>
                  </div>

                  {showTwinOptions && (
                    <div className="bg-white/90 p-3 rounded-xl border border-amber-200 space-y-1.5">
                      <span className="text-[11px] font-black text-amber-950 block">
                        👯 쌍둥이 리콜 출제 기준
                      </span>
                      <div className="space-y-1">
                        <button
                          type="button"
                          onClick={() => state.setInstallmentRecallTwinMode('same')}
                          className={`w-full px-2.5 py-1.5 rounded-lg border text-left text-[11px] font-bold flex items-center justify-between cursor-pointer ${
                            state.installmentRecallTwinMode === 'same'
                              ? 'bg-amber-50 border-amber-500 text-amber-950'
                              : 'bg-slate-50 border-slate-200 text-slate-600'
                          }`}
                        >
                          <span>동일 문항 재출제</span>
                          <span className="text-[9px] px-1.5 py-0.2 rounded bg-amber-500 text-white font-black">
                            기본
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => state.setInstallmentRecallTwinMode('next_twin')}
                          disabled={!isTwinExamMode}
                          className={`w-full px-2.5 py-1.5 rounded-lg border text-left text-[11px] font-bold flex items-center justify-between cursor-pointer disabled:opacity-45 ${
                            state.installmentRecallTwinMode === 'next_twin'
                              ? 'bg-purple-50 border-purple-500 text-purple-950'
                              : 'bg-slate-50 border-slate-200 text-slate-600'
                          }`}
                        >
                          <span>다음 차수 쌍둥이 승급</span>
                          <span className="text-[9px] text-purple-600 font-bold">변형</span>
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="bg-white/90 p-3 rounded-xl border border-amber-200 space-y-1.5">
                    <span className="text-[11px] font-black text-amber-950 block">
                      🔓 학생 세트 해금 규칙
                    </span>
                    <div className="space-y-1">
                      <button
                        type="button"
                        onClick={() => state.setInstallmentUnlockMode('sequential')}
                        className={`w-full px-2.5 py-1.5 rounded-lg border text-left text-[11px] font-bold flex items-center justify-between cursor-pointer ${
                          state.installmentUnlockMode === 'sequential'
                            ? 'bg-amber-50 border-amber-500 text-amber-950'
                            : 'bg-slate-50 border-slate-200 text-slate-600'
                        }`}
                      >
                        <span>완료 시 순차 해금</span>
                        <span className="text-[9px] px-1.5 py-0.2 rounded bg-amber-500 text-white font-black">
                          기본
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => state.setInstallmentUnlockMode('free')}
                        className={`w-full px-2.5 py-1.5 rounded-lg border text-left text-[11px] font-bold flex items-center justify-between cursor-pointer ${
                          state.installmentUnlockMode === 'free'
                            ? 'bg-emerald-50 border-emerald-500 text-emerald-950'
                            : 'bg-slate-50 border-slate-200 text-slate-600'
                        }`}
                      >
                        <span>자유 선택 (전체 오픈)</span>
                        <span className="text-[9px] text-emerald-700 font-bold">자율</span>
                      </button>
                    </div>
                  </div>
                </div>

                {/* 2-C. 실시간 세트 분할 미리보기 & 세트별 개별 바퀴수 / 시작시간 / 수동 시간 조정 */}
                {questionCount > 0 ? (
                  <div className="bg-white/95 border border-amber-300 rounded-xl p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-black text-amber-950 flex items-center gap-1.5">
                        <span>🗓️</span> 할부·누적 코스 미리보기 (묶음별 바퀴수 · 시작시간 개별 설정)
                      </span>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[10px] font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded-full">
                          🔀 바퀴마다 이전 문항 겹침 없이 순환 투입
                        </span>
                        <span className="text-[10px] font-black text-indigo-800 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-full">
                          총 {installmentPreview.totalCourseRounds}바퀴 ·{' '}
                          {baseMin === 0
                            ? '자율(무제한)'
                            : `누적 약 ${installmentPreview.totalCourseMinutes}분`}
                        </span>
                      </div>
                    </div>

                    {baseMin > 0 && (
                      <div className="flex flex-wrap items-center justify-between gap-2 bg-indigo-50/70 border border-indigo-200 rounded-lg px-2.5 py-2 text-[10.5px]">
                        <span className="font-black text-indigo-950 flex items-center gap-1">
                          <span>⏱️</span> 묶음당 1바퀴 시작시간:
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <div className="flex items-center gap-1 bg-white border border-indigo-200 rounded-md px-1.5 py-0.5">
                            <input
                              type="number"
                              min={1}
                              max={180}
                              value={state.installmentUniformStartInput}
                              onChange={(e) =>
                                state.setInstallmentUniformStartInput(
                                  Math.max(1, parseInt(e.target.value, 10) || 1)
                                )
                              }
                              className="w-10 text-center font-black text-[11px] text-indigo-900 focus:outline-none"
                            />
                            <span className="text-slate-500 font-bold">분</span>
                            <button
                              type="button"
                              onClick={() =>
                                applyUniformStartToAllSets(state.installmentUniformStartInput)
                              }
                              className="px-1.5 py-0.5 rounded bg-indigo-600 hover:bg-indigo-700 text-white font-black cursor-pointer"
                            >
                              전 묶음 동일 적용
                            </button>
                          </div>

                          <div className="flex items-center gap-1 bg-white border border-amber-300 rounded-md px-1.5 py-0.5">
                            <span className="text-amber-900 font-bold">리콜 1문항당 +</span>
                            <input
                              type="number"
                              min={0}
                              max={30}
                              value={state.installmentRecallBonusMin}
                              onChange={(e) =>
                                state.setInstallmentRecallBonusMin(
                                  Math.max(0, parseInt(e.target.value, 10) || 0)
                                )
                              }
                              className="w-8 text-center font-black text-[11px] text-amber-900 focus:outline-none"
                            />
                            <span className="text-slate-500 font-bold">분</span>
                            <button
                              type="button"
                              onClick={() =>
                                applyRecallBonusToAllSets(state.installmentRecallBonusMin)
                              }
                              className="px-1.5 py-0.5 rounded bg-amber-500 hover:bg-amber-600 text-white font-black cursor-pointer"
                              title="1묶음 시작시간을 기준으로 이후 묶음에 리콜 문항 수만큼 시간 자동 가산"
                            >
                              가산 적용
                            </button>
                          </div>

                          {hasAnyPinnedStart && (
                            <button
                              type="button"
                              onClick={() => {
                                state.setInstallmentSetStartDurations({});
                                if (state.treasureTimeMode === 'manual')
                                  state.setInstallmentManualSetDurations({});
                              }}
                              className="px-2 py-1 rounded-md bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 font-bold cursor-pointer"
                            >
                              상단({baseMin}분) 비례 복원
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                    {isManualActive && (
                      <div className="flex flex-wrap items-center justify-between gap-2 bg-amber-50/90 border border-amber-200 rounded-lg px-2.5 py-1.5 text-[10.5px]">
                        <span className="font-bold text-amber-900">
                          ✏️ 아래 각 묶음 카드 안의 바퀴별 시간(분)을 직접 입력할 수 있습니다.
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              state.populateManualDurationsFromBase(questionCount, baseMin, true)
                            }
                            className="px-2 py-0.5 rounded bg-white border border-amber-300 hover:bg-amber-100 text-amber-900 font-black cursor-pointer"
                          >
                            시작시간 기준 -{state.treasurePercentReduction}% 채우기
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              state.populateManualDurationsFromBase(questionCount, baseMin, false)
                            }
                            className="px-2 py-0.5 rounded bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 font-bold cursor-pointer"
                          >
                            1바퀴 동일시간 채우기
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                      {installmentPreview.sets.map((s) => {
                        const sIdx = s.setIndex;
                        const firstDur = s.roundDurations[0] ?? 0;
                        const lastDur = s.roundDurations[s.roundDurations.length - 1] ?? firstDur;

                        return (
                          <div
                            key={sIdx}
                            className={`p-2.5 rounded-xl border space-y-2 flex flex-col justify-between ${
                              sIdx === 0
                                ? 'bg-slate-50 border-slate-200'
                                : 'bg-amber-50/50 border-amber-200'
                            }`}
                          >
                            <div className="flex items-center justify-between text-[11px] font-black text-slate-800">
                              <span>{sIdx + 1}묶음</span>
                              <span className="px-1.5 py-0.2 rounded bg-indigo-100 text-indigo-700 text-[9px]">
                                #{s.startNum}~#{s.endNum}
                              </span>
                            </div>

                            <div className="text-[11px] leading-snug bg-white rounded-lg p-2 border border-slate-200/80">
                              <div className="font-bold text-slate-700">신규 {s.coreCount}문항</div>
                              {s.recallCount > 0 ? (
                                <div className="font-black text-amber-700">
                                  + 리콜 {s.recallCount}문항
                                </div>
                              ) : (
                                <div className="text-[10px] text-slate-400">(리콜 없음)</div>
                              )}
                              <div className="font-black text-indigo-700 mt-0.5 pt-0.5 border-t border-slate-100">
                                = 바퀴당 {s.activeCount}문항
                              </div>
                            </div>

                            <div className="flex items-center justify-between bg-white border border-amber-300 rounded-lg px-1.5 py-1">
                              <button
                                type="button"
                                onClick={() =>
                                  state.setInstallmentSetRounds((prev) => ({
                                    ...prev,
                                    [sIdx]: Math.max(
                                      1,
                                      (prev[sIdx] ?? state.installmentDefaultRounds) - 1
                                    ),
                                  }))
                                }
                                className="w-5 h-5 rounded bg-amber-100 hover:bg-amber-200 text-amber-900 font-black text-xs flex items-center justify-center cursor-pointer"
                              >
                                -
                              </button>
                              <span className="text-[11px] font-black text-slate-900">
                                {s.setRounds}바퀴
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  state.setInstallmentSetRounds((prev) => ({
                                    ...prev,
                                    [sIdx]: (prev[sIdx] ?? state.installmentDefaultRounds) + 1,
                                  }))
                                }
                                className="w-5 h-5 rounded bg-amber-100 hover:bg-amber-200 text-amber-900 font-black text-xs flex items-center justify-center cursor-pointer"
                              >
                                +
                              </button>
                            </div>

                            {baseMin > 0 && (
                              <div
                                className={`rounded-lg px-1.5 py-1 border space-y-1 ${
                                  s.isPinnedStart
                                    ? 'bg-indigo-50/70 border-indigo-300'
                                    : 'bg-white border-slate-200'
                                }`}
                              >
                                <div className="flex items-center justify-between text-[9.5px] font-bold">
                                  <span className="text-slate-600">⏱️ 시작시간</span>
                                  {s.isPinnedStart ? (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        state.setInstallmentSetStartDurations((prev) => {
                                          const copy = { ...prev };
                                          delete copy[sIdx];
                                          return copy;
                                        });
                                      }}
                                      className="text-indigo-700 hover:text-indigo-900 font-black cursor-pointer"
                                      title="클릭 시 상단 시간 비례 자동 계산으로 복원"
                                    >
                                      📌고정 ×
                                    </button>
                                  ) : (
                                    <span className="text-slate-400">비례자동</span>
                                  )}
                                </div>
                                <div className="flex items-center justify-between gap-1">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateSetStartDuration(sIdx, s.effectiveStartMin - 1)
                                    }
                                    className="w-5 h-5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 font-black text-xs flex items-center justify-center cursor-pointer"
                                  >
                                    -
                                  </button>
                                  <div className="flex items-center gap-0.5">
                                    <input
                                      type="number"
                                      min={1}
                                      max={300}
                                      value={s.effectiveStartMin}
                                      onChange={(e) =>
                                        updateSetStartDuration(
                                          sIdx,
                                          parseInt(e.target.value, 10) || 1
                                        )
                                      }
                                      className="w-10 text-center text-[11px] font-black text-indigo-950 bg-white border border-indigo-200 rounded py-0.2 focus:outline-none"
                                    />
                                    <span className="text-[10px] font-bold text-slate-500">분</span>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateSetStartDuration(sIdx, s.effectiveStartMin + 1)
                                    }
                                    className="w-5 h-5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 font-black text-xs flex items-center justify-center cursor-pointer"
                                  >
                                    +
                                  </button>
                                </div>
                              </div>
                            )}

                            {baseMin === 0 ? (
                              <div className="text-[10px] font-bold text-emerald-700 text-center bg-emerald-50 rounded-md py-1 border border-emerald-200">
                                ♾️ 자율 학습 (무제한)
                              </div>
                            ) : isManualActive ? (
                              <div className="space-y-1 bg-white rounded-lg p-1.5 border border-amber-200">
                                <div className="grid grid-cols-2 gap-1">
                                  {s.roundDurations.map((dur, rIdx) => (
                                    <label
                                      key={rIdx}
                                      className="flex items-center justify-between gap-1 text-[9.5px] font-bold text-slate-600 bg-slate-50 px-1.5 py-0.5 rounded border border-slate-200"
                                    >
                                      <span>{rIdx + 1}바퀴</span>
                                      <div className="flex items-center gap-0.5">
                                        <input
                                          type="number"
                                          min={1}
                                          max={180}
                                          value={dur}
                                          onChange={(e) => {
                                            const val = Math.max(
                                              1,
                                              parseInt(e.target.value, 10) || 1
                                            );
                                            state.setInstallmentManualSetDurations((prev) => {
                                              const baseArr = prev[sIdx]
                                                ? [...prev[sIdx]]
                                                : [...s.roundDurations];
                                              while (baseArr.length < s.setRounds) {
                                                baseArr.push(
                                                  s.roundDurations[baseArr.length] ??
                                                    s.effectiveStartMin
                                                );
                                              }
                                              baseArr[rIdx] = val;
                                              return { ...prev, [sIdx]: baseArr };
                                            });
                                          }}
                                          className="w-9 text-center font-black text-[10px] text-amber-900 bg-white border border-amber-300 rounded py-0.2 focus:outline-none"
                                        />
                                        <span>분</span>
                                      </div>
                                    </label>
                                  ))}
                                </div>
                                <div className="text-[9.5px] font-black text-amber-800 text-center pt-0.5 border-t border-slate-100">
                                  소계 {s.setTotalMin}분
                                </div>
                              </div>
                            ) : (
                              <div className="space-y-1 text-center bg-white/90 rounded-lg p-1.5 border border-slate-200/70">
                                <div className="text-[10px] font-black text-slate-700">
                                  {firstDur === lastDur
                                    ? `⏱️ 바퀴당 ${firstDur}분`
                                    : `⏱️ 1바퀴 ${firstDur}분 ➔ ${s.setRounds}바퀴 ${lastDur}분`}
                                </div>
                                {s.roundDurations.length > 1 && (
                                  <div className="text-[9px] text-slate-500 font-medium leading-tight">
                                    {s.roundDurations.map((d, idx) => `${idx + 1}R:${d}`).join(' · ')}분
                                  </div>
                                )}
                                <div className="text-[9.5px] font-black text-indigo-700">
                                  소계 {s.setTotalMin}분
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="bg-white/80 border border-amber-200 rounded-xl p-3 text-[11px] font-bold text-amber-800 text-center">
                    장바구니에 문항을 1개 이상 담으면 세트 분할 및 기억소환 코스 미리보기가 표시됩니다.
                  </div>
                )}
              </div>
            )}

            {/* 3. 타임어택 방식 라디오 카드 */}
            <div className="space-y-2">
              <label className="text-xs font-black text-amber-950 block">
                ⏱️ 타임어택 (시간 단축) 방식 선택
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {[
                  { id: 'percent', label: '일괄 % 감소', desc: '매회 동일 % 단축' },
                  { id: 'manual', label: '회차별 직접 입력', desc: '회차·바퀴별 분 지정' },
                  { id: 'variable_percent', label: '단계별 가변 %', desc: '회차 사이별 차등 단축' },
                  { id: 'fixed', label: '고정 시간', desc: '동일 시간 반복' },
                ].map((m) => (
                  <div
                    key={m.id}
                    onClick={() => {
                      const nextMode = m.id as TimeAttackMode;
                      state.setTreasureTimeMode(nextMode);
                      if (nextMode === 'manual') {
                        if (
                          !state.installmentEnabled &&
                          state.treasureManualDurations.length < state.treasureRounds
                        ) {
                          state.populateManualDurationsFromBase(
                            questionCount,
                            Math.max(1, baseMin),
                            true
                          );
                        }
                      }
                    }}
                    className={`p-2 rounded-xl border-2 cursor-pointer transition-all text-center select-none ${
                      state.treasureTimeMode === m.id
                        ? 'border-amber-500 bg-white shadow-xs ring-1 ring-amber-400'
                        : 'border-amber-200/70 bg-white/60 hover:bg-white'
                    }`}
                  >
                    <span className="text-xs font-black text-amber-950 block">{m.label}</span>
                    <span className="text-[9px] text-slate-500 block mt-0.5">{m.desc}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* 4. 타임어택 세부 옵션 인풋 */}
            {state.treasureTimeMode === 'percent' && (
              <div className="bg-white/80 p-3 rounded-xl border border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-bold text-amber-900">회차당 시간 감소율:</span>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {[10, 15, 20, 25].map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => state.setTreasurePercentReduction(p)}
                      className={`px-2 py-1 rounded text-[11px] font-black cursor-pointer ${
                        state.treasurePercentReduction === p
                          ? 'bg-amber-500 text-white'
                          : 'bg-amber-50 text-amber-800 hover:bg-amber-100'
                      }`}
                    >
                      -{p}%
                    </button>
                  ))}
                  <input
                    type="number"
                    min={0}
                    max={50}
                    value={state.treasurePercentReduction}
                    onChange={(e) =>
                      state.setTreasurePercentReduction(
                        Math.max(0, parseInt(e.target.value, 10) || 0)
                      )
                    }
                    className="w-14 px-2 py-1 rounded border border-amber-300 text-center font-black text-xs"
                  />
                  <span className="font-bold text-slate-500">%</span>
                </div>
              </div>
            )}

            {state.treasureTimeMode === 'manual' && (
              <div className="bg-white/90 p-3 rounded-xl border border-amber-200 space-y-2 text-xs">
                {baseMin === 0 ? (
                  <div className="text-[11px] font-bold text-emerald-700">
                    ♾️ 상단에서 <strong>시간제한 없음(자율)</strong>이 선택되어 있습니다. 회차별 분을 직접 입력하려면 상단에서 <strong>제한시간 설정</strong>을 선택해주세요.
                  </div>
                ) : state.installmentEnabled ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="font-bold text-amber-900">
                      ✏️ 할부·누적 모드에서는 위의 <strong>할부·누적 코스 미리보기</strong> 각 묶음 카드 안에서 바퀴별 시간을 직접 수정할 수 있습니다.
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        state.populateManualDurationsFromBase(questionCount, baseMin, true)
                      }
                      className="px-2.5 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 font-black text-[10.5px] cursor-pointer shrink-0"
                    >
                      상단({baseMin}분) 기준 자동 채우기
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-black text-amber-950">
                        ✏️ 회차별 제한 시간 직접 입력 (1회차는 상단 시간과 동기화)
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          state.populateManualDurationsFromBase(questionCount, baseMin, true)
                        }
                        className="px-2.5 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 font-black text-[10.5px] cursor-pointer"
                      >
                        상단({baseMin}분) -{state.treasurePercentReduction}% 기준 채우기
                      </button>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                      {Array.from({ length: Math.min(12, state.treasureRounds) }, (_, idx) => {
                        const r = idx + 1;
                        const currentVal =
                          state.treasureManualDurations[idx] &&
                          state.treasureManualDurations[idx] > 0
                            ? state.treasureManualDurations[idx]
                            : calculateRoundDuration(
                                Math.max(1, baseMin),
                                r,
                                'percent',
                                state.treasurePercentReduction
                              );
                        return (
                          <label
                            key={r}
                            className="flex items-center gap-1.5 bg-amber-50/70 border border-amber-200 rounded-lg px-2 py-1"
                          >
                            <span className="text-[11px] font-black text-amber-900">{r}회차</span>
                            <input
                              type="number"
                              min={1}
                              max={300}
                              value={currentVal}
                              onChange={(e) => {
                                const val = Math.max(1, parseInt(e.target.value, 10) || 1);
                                state.setTreasureManualDurations((prev) => {
                                  const baseArr = Array.from(
                                    { length: Math.max(state.treasureRounds, prev.length) },
                                    (__, i2) =>
                                      prev[i2] && prev[i2] > 0
                                        ? prev[i2]
                                        : calculateRoundDuration(
                                            Math.max(1, baseMin),
                                            i2 + 1,
                                            'percent',
                                            state.treasurePercentReduction
                                          )
                                  );
                                  baseArr[idx] = val;
                                  return baseArr;
                                });
                                if (idx === 0) {
                                  onChangeBaseDurationMin?.(val);
                                }
                              }}
                              className="w-12 px-1 py-0.5 rounded border border-amber-300 bg-white text-center font-black text-xs text-slate-900"
                            />
                            <span className="text-[10px] font-bold text-slate-500">분</span>
                          </label>
                        );
                      })}
                      {state.treasureRounds > 12 && (
                        <span className="text-[10px] font-bold text-amber-700">
                          (13~{state.treasureRounds}회차는 상단 기준시간 유지)
                        </span>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}

            {state.treasureTimeMode === 'variable_percent' && (() => {
              const maxRoundsForSteps = state.installmentEnabled
                ? Math.max(2, ...installmentPreview.sets.map((s) => s.setRounds))
                : Math.max(2, state.treasureRounds);
              const stepCount = Math.min(8, Math.max(1, maxRoundsForSteps - 1));
              const unitLabel = state.installmentEnabled ? '바퀴' : '회차';
              return (
                <div className="bg-white/90 p-3 rounded-xl border border-amber-200 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-black text-amber-950">
                      📉 단계별 시간 감소율(%) 직접 지정
                    </span>
                    <span className="text-[10px] text-slate-500 font-bold">
                      직전 {unitLabel} 대비 단축률
                    </span>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    {Array.from({ length: stepCount }, (_, idx) => {
                      const pVal =
                        state.treasureVariableReductions[idx] ?? state.treasurePercentReduction;
                      return (
                        <label
                          key={idx}
                          className="flex items-center gap-1 bg-amber-50/70 border border-amber-200 rounded-lg px-2 py-1"
                        >
                          <span className="text-[10.5px] font-black text-amber-900">
                            {idx + 1}➔{idx + 2}
                            {unitLabel}
                          </span>
                          <input
                            type="number"
                            min={0}
                            max={70}
                            value={pVal}
                            onChange={(e) => {
                              const val = Math.max(
                                0,
                                Math.min(70, parseInt(e.target.value, 10) || 0)
                              );
                              state.setTreasureVariableReductions((prev) => {
                                const next = [...prev];
                                next[idx] = val;
                                return next;
                              });
                            }}
                            className="w-11 px-1 py-0.5 rounded border border-amber-300 bg-white text-center font-black text-xs text-slate-900"
                          />
                          <span className="text-[10px] font-bold text-slate-500">%</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              );
            })()}

            {/* 5. 일반 일괄 모드 타임라인 미리보기 */}
            {!state.installmentEnabled && (() => {
              const allDurs = Array.from(
                { length: Math.max(1, state.treasureRounds) },
                (_, i) =>
                  calculateRoundDuration(
                    baseMin,
                    i + 1,
                    state.treasureTimeMode,
                    state.treasurePercentReduction,
                    state.treasureManualDurations,
                    state.treasureVariableReductions
                  )
              );
              const totalBatchMin = allDurs.reduce((acc, d) => acc + d, 0);

              return (
                <div className="bg-amber-900/5 border border-amber-200/80 rounded-xl p-3 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-black text-amber-900 flex items-center gap-1">
                      <span>🎯</span> 회차별 예상 타임어택 코스 미리보기:
                    </span>
                    <span className="text-[10px] font-black text-amber-900 bg-white/80 px-2 py-0.5 rounded-full border border-amber-200">
                      총 {state.treasureRounds}회차 ·{' '}
                      {baseMin === 0 ? '자율(무제한)' : `완주 누적 약 ${totalBatchMin}분`}
                    </span>
                  </div>
                  {baseMin === 0 ? (
                    <div className="text-xs font-bold text-emerald-700 py-1">
                      ♾️ 모든 {state.treasureRounds}회차가 시간제한 없음(자율 학습)으로 진행됩니다.
                    </div>
                  ) : (
                    <div className="flex items-center gap-1.5 flex-wrap text-xs">
                      {allDurs.slice(0, 10).map((dur, i) => {
                        const r = i + 1;
                        return (
                          <div key={r} className="flex items-center gap-1">
                            <span className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 font-black text-amber-950 text-[11px] shadow-2xs">
                              {r}회차: <strong className="text-amber-700 font-extrabold">{dur}분</strong>
                            </span>
                            {r < Math.min(10, state.treasureRounds) && (
                              <span className="text-amber-400 font-bold">➔</span>
                            )}
                          </div>
                        );
                      })}
                      {state.treasureRounds > 10 && (
                        <span className="text-[10px] text-amber-600 font-bold">
                          ... (총 {state.treasureRounds}회차까지 진행)
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        )}
      </div>
    </div>
  );
}
