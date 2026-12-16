'use client';

import { useCallback, useState } from 'react';
import {
  buildInstallmentPlan,
  calculateInstallmentRoundDuration,
  calculateRoundDuration,
  DEFAULT_TREASURE_TEMPLATES,
  getInstallmentScaledBaseMin,
  getInstallmentTotalRounds,
  InstallmentRecallMode,
  InstallmentRecallTwinMode,
  InstallmentUnlockMode,
  TimeAttackMode,
  TreasureConfig,
  TreasureTemplate,
} from './treasureTypes';

const STORAGE_KEY_TREASURE_TEMPLATES = 'eduest_treasure_templates';

export interface InstallmentPreviewSet {
  setIndex: number;
  startNum: number;
  endNum: number;
  coreCount: number;
  recallCount: number;
  activeCount: number;
  setRounds: number;
  scaledBaseMin: number;
  effectiveStartMin: number;
  isPinnedStart: boolean;
  roundDurations: number[];
  setTotalMin: number;
}

export interface InstallmentPreviewSummary {
  sets: InstallmentPreviewSet[];
  totalCourseRounds: number;
  totalCourseMinutes: number;
}

export interface UseTreasureConfigStateOptions {
  defaultEnabled?: boolean;
  defaultRounds?: number;
}

export function useTreasureConfigState(options?: UseTreasureConfigStateOptions) {
  const [treasureEnabled, setTreasureEnabled] = useState<boolean>(
    options?.defaultEnabled ?? true
  );
  const [treasureRounds, setTreasureRounds] = useState<number>(
    options?.defaultRounds ?? 3
  );
  const [treasureShuffle, setTreasureShuffle] = useState<boolean>(true);
  const [treasureTimeMode, setTreasureTimeMode] = useState<TimeAttackMode>('percent');
  const [treasurePercentReduction, setTreasurePercentReduction] = useState<number>(10);
  const [treasureManualDurations, setTreasureManualDurations] = useState<number[]>([]);
  const [treasureVariableReductions, setTreasureVariableReductions] = useState<number[]>([10, 15, 20]);

  const [treasureTemplates, setTreasureTemplates] = useState<TreasureTemplate[]>(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem(STORAGE_KEY_TREASURE_TEMPLATES);
        if (saved) return JSON.parse(saved);
      } catch {}
    }
    return DEFAULT_TREASURE_TEMPLATES;
  });
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('tpl_standard');
  const [newTemplateNameInput, setNewTemplateNameInput] = useState<string>('');
  const [showSaveTemplateModal, setShowSaveTemplateModal] = useState<boolean>(false);

  // 🧩 할부·누적 보물회수 옵션 상태
  const [installmentEnabled, setInstallmentEnabled] = useState<boolean>(false);
  const [installmentChunkSize, setInstallmentChunkSize] = useState<number>(5);
  const [installmentDefaultRounds, setInstallmentDefaultRounds] = useState<number>(5);
  const [installmentSetRounds, setInstallmentSetRounds] = useState<Record<number, number>>({});
  const [installmentSetStartDurations, setInstallmentSetStartDurations] = useState<Record<number, number>>({});
  const [installmentUniformStartInput, setInstallmentUniformStartInput] = useState<number>(15);
  const [installmentRecallBonusMin, setInstallmentRecallBonusMin] = useState<number>(3);
  const [installmentManualSetDurations, setInstallmentManualSetDurations] = useState<Record<number, number[]>>({});
  const [installmentRecallMode, setInstallmentRecallMode] = useState<InstallmentRecallMode>('per_set');
  const [installmentRecallPoolCount, setInstallmentRecallPoolCount] = useState<number>(1);
  const [installmentRecallTwinMode, setInstallmentRecallTwinMode] = useState<InstallmentRecallTwinMode>('same');
  const [installmentUnlockMode, setInstallmentUnlockMode] = useState<InstallmentUnlockMode>('sequential');
  const [installmentShowRecallBadge, setInstallmentShowRecallBadge] = useState<boolean>(true);

  const applyTreasureTemplate = useCallback((tpl: TreasureTemplate) => {
    setSelectedTemplateId(tpl.id);
    setTreasureRounds(tpl.total_rounds);
    setTreasureShuffle(tpl.enable_shuffle);
    setTreasureTimeMode(tpl.time_attack_mode);
    setTreasurePercentReduction(tpl.percent_reduction);
    if (tpl.manual_durations) setTreasureManualDurations(tpl.manual_durations);
    if (tpl.variable_reductions) setTreasureVariableReductions(tpl.variable_reductions);
    if (tpl.installment_preset) {
      setInstallmentEnabled(tpl.installment_preset.enabled);
      setInstallmentChunkSize(tpl.installment_preset.chunk_size);
      setInstallmentDefaultRounds(tpl.installment_preset.default_rounds_per_set);
      setInstallmentSetRounds({});
      setInstallmentSetStartDurations({});
      setInstallmentManualSetDurations({});
      setInstallmentRecallMode(tpl.installment_preset.recall_mode);
      setInstallmentRecallPoolCount(tpl.installment_preset.recall_pool_count || 1);
      setInstallmentRecallTwinMode(tpl.installment_preset.recall_twin_mode);
      setInstallmentUnlockMode(tpl.installment_preset.unlock_mode);
      setInstallmentShowRecallBadge(tpl.installment_preset.show_recall_badge ?? true);
    } else {
      setInstallmentEnabled(false);
    }
  }, []);

  const resetInstallmentPerExamOverrides = useCallback(
    (totalQ: number, recommendedMin: number) => {
      setInstallmentSetRounds({});
      setInstallmentSetStartDurations({});
      setInstallmentUniformStartInput(
        Math.max(
          5,
          Math.min(
            60,
            Math.round(
              (recommendedMin * Math.min(installmentChunkSize, Math.max(1, totalQ))) /
                Math.max(1, totalQ)
            )
          )
        )
      );
      setInstallmentManualSetDurations({});
    },
    [installmentChunkSize]
  );

  const computeInstallmentPreview = useCallback(
    (totalQ: number, baseMin: number): InstallmentPreviewSummary => {
      if (totalQ <= 0) {
        return { sets: [], totalCourseRounds: 0, totalCourseMinutes: 0 };
      }
      const safeChunk = Math.max(1, installmentChunkSize);
      const numSets = Math.ceil(totalQ / safeChunk);
      const safeBaseMin = baseMin <= 0 ? 0 : Math.max(1, baseMin);
      let cumulativePrevQ = 0;
      let totalCourseRounds = 0;
      let totalCourseMinutes = 0;

      const metaSets = Array.from({ length: numSets }, (_, sIdx) => {
        const startNum = sIdx * safeChunk + 1;
        const endNum = Math.min((sIdx + 1) * safeChunk, totalQ);
        const coreCount = endNum - startNum + 1;
        const recallCount =
          sIdx === 0
            ? 0
            : installmentRecallMode === 'per_set'
            ? sIdx
            : Math.min(installmentRecallPoolCount, cumulativePrevQ);
        const activeCount = coreCount + recallCount;
        const setRounds = Math.max(1, installmentSetRounds[sIdx] ?? installmentDefaultRounds);
        const scaledBaseMin = getInstallmentScaledBaseMin(safeBaseMin, totalQ, activeCount);
        const customStart = installmentSetStartDurations[sIdx];
        const isPinnedStart = safeBaseMin > 0 && typeof customStart === 'number' && customStart > 0;
        const effectiveStartMin =
          safeBaseMin <= 0
            ? 0
            : isPinnedStart
            ? Math.max(1, Math.round(customStart))
            : scaledBaseMin;
        cumulativePrevQ += coreCount;

        return {
          setIndex: sIdx,
          startNum,
          endNum,
          coreCount,
          recallCount,
          activeCount,
          setRounds,
          scaledBaseMin,
          effectiveStartMin,
          isPinnedStart,
        };
      });

      const virtualPlanSets = metaSets.map((m) => ({
        set_index: m.setIndex,
        question_ids: [] as string[],
        rounds: m.setRounds,
        start_duration_min: m.isPinnedStart ? m.effectiveStartMin : undefined,
        manual_round_durations: installmentManualSetDurations[m.setIndex],
      }));

      const sets: InstallmentPreviewSet[] = metaSets.map((m) => {
        const roundDurations = Array.from({ length: m.setRounds }, (_, rIdx) => {
          const r = rIdx + 1;
          return calculateInstallmentRoundDuration(
            safeBaseMin,
            totalQ,
            m.activeCount,
            r,
            {
              time_attack_mode: treasureTimeMode,
              percent_reduction: treasurePercentReduction,
              manual_durations: treasureManualDurations,
              variable_reductions: treasureVariableReductions,
              installment: { sets: virtualPlanSets },
            },
            m.setIndex
          );
        });

        const setTotalMin = roundDurations.reduce((acc, d) => acc + d, 0);
        totalCourseRounds += m.setRounds;
        totalCourseMinutes += setTotalMin;

        return {
          ...m,
          roundDurations,
          setTotalMin,
        };
      });

      return { sets, totalCourseRounds, totalCourseMinutes };
    },
    [
      installmentChunkSize,
      installmentDefaultRounds,
      installmentSetRounds,
      installmentSetStartDurations,
      installmentRecallMode,
      installmentRecallPoolCount,
      treasureTimeMode,
      treasurePercentReduction,
      treasureManualDurations,
      treasureVariableReductions,
      installmentManualSetDurations,
    ]
  );

  const populateManualDurationsFromBase = useCallback(
    (totalQ: number, baseMinInput: number, applyPercentDecay: boolean) => {
      const baseMin = Math.max(1, baseMinInput);
      const nextBatch = Array.from({ length: Math.max(1, treasureRounds) }, (_, i) =>
        calculateRoundDuration(
          baseMin,
          i + 1,
          applyPercentDecay ? 'percent' : 'fixed',
          treasurePercentReduction
        )
      );
      setTreasureManualDurations(nextBatch);

      if (totalQ > 0) {
        const preview = computeInstallmentPreview(totalQ, baseMin);
        const nextInst: Record<number, number[]> = {};
        preview.sets.forEach((s) => {
          nextInst[s.setIndex] = Array.from({ length: s.setRounds }, (_, rIdx) =>
            calculateInstallmentRoundDuration(
              baseMin,
              totalQ,
              s.activeCount,
              rIdx + 1,
              {
                time_attack_mode: applyPercentDecay ? 'percent' : 'fixed',
                percent_reduction: treasurePercentReduction,
                installment: {
                  sets: preview.sets.map((ms) => ({
                    set_index: ms.setIndex,
                    question_ids: [],
                    rounds: ms.setRounds,
                    start_duration_min: ms.effectiveStartMin > 0 ? ms.effectiveStartMin : undefined,
                  })),
                },
              },
              s.setIndex
            )
          );
        });
        setInstallmentManualSetDurations(nextInst);
      }
    },
    [treasureRounds, treasurePercentReduction, computeInstallmentPreview]
  );

  const saveCurrentAsTemplate = useCallback(
    (name: string) => {
      if (!name.trim()) return;
      const newTpl: TreasureTemplate = {
        id: `tpl_custom_${Date.now()}`,
        name: name.trim(),
        total_rounds: treasureRounds,
        enable_shuffle: treasureShuffle,
        time_attack_mode: treasureTimeMode,
        percent_reduction: treasurePercentReduction,
        manual_durations: treasureTimeMode === 'manual' ? treasureManualDurations : undefined,
        variable_reductions:
          treasureTimeMode === 'variable_percent' ? treasureVariableReductions : undefined,
        installment_preset: installmentEnabled
          ? {
              enabled: true,
              chunk_size: installmentChunkSize,
              default_rounds_per_set: installmentDefaultRounds,
              recall_mode: installmentRecallMode,
              recall_pool_count: installmentRecallPoolCount,
              recall_twin_mode: installmentRecallTwinMode,
              unlock_mode: installmentUnlockMode,
              show_recall_badge: installmentShowRecallBadge,
            }
          : undefined,
        is_custom: true,
      };
      const updated = [...treasureTemplates, newTpl];
      setTreasureTemplates(updated);
      setSelectedTemplateId(newTpl.id);
      if (typeof window !== 'undefined') {
        localStorage.setItem(STORAGE_KEY_TREASURE_TEMPLATES, JSON.stringify(updated));
      }
      setNewTemplateNameInput('');
      setShowSaveTemplateModal(false);
      alert(`🎉 '${name}' 템플릿이 성공적으로 저장되었습니다!`);
    },
    [
      treasureRounds,
      treasureShuffle,
      treasureTimeMode,
      treasurePercentReduction,
      treasureManualDurations,
      treasureVariableReductions,
      installmentEnabled,
      installmentChunkSize,
      installmentDefaultRounds,
      installmentRecallMode,
      installmentRecallPoolCount,
      installmentRecallTwinMode,
      installmentUnlockMode,
      installmentShowRecallBadge,
      treasureTemplates,
    ]
  );

  const deleteTreasureTemplate = useCallback(
    (id: string) => {
      if (!confirm('선택한 템플릿을 삭제하시겠습니까?')) return;
      const updated = treasureTemplates.filter((t) => t.id !== id);
      setTreasureTemplates(updated);
      if (selectedTemplateId === id) {
        setSelectedTemplateId('tpl_standard');
        applyTreasureTemplate(DEFAULT_TREASURE_TEMPLATES[0]);
      }
      if (typeof window !== 'undefined') {
        localStorage.setItem(STORAGE_KEY_TREASURE_TEMPLATES, JSON.stringify(updated));
      }
    },
    [treasureTemplates, selectedTemplateId, applyTreasureTemplate]
  );

  const buildTreasureConfigPayload = useCallback(
    (
      questionIds: string[],
      baseDurationMin: number,
      options?: {
        recallVariantQuestions?: Record<string, any>;
        allowTwinRecall?: boolean;
      }
    ): TreasureConfig | undefined => {
      if (!treasureEnabled) return undefined;

      const finalDuration = baseDurationMin <= 0 ? 0 : Math.max(1, Math.round(baseDurationMin));
      let installmentPayload: TreasureConfig['installment'] = undefined;
      let effectiveTotalRounds = Math.max(1, treasureRounds);

      if (installmentEnabled && questionIds.length > 0) {
        const preview = computeInstallmentPreview(questionIds.length, finalDuration);
        const resolvedSetManualMap: Record<number, number[]> | undefined =
          treasureTimeMode === 'manual' && finalDuration > 0
            ? Object.fromEntries(preview.sets.map((s) => [s.setIndex, s.roundDurations]))
            : undefined;

        const setsPlan = buildInstallmentPlan(questionIds, {
          chunkSize: installmentChunkSize,
          defaultRoundsPerSet: installmentDefaultRounds,
          setRoundsOverrides: installmentSetRounds,
          recallMode: installmentRecallMode,
          recallPoolCount: installmentRecallPoolCount,
          setStartDurations: finalDuration > 0 ? installmentSetStartDurations : undefined,
          setManualDurations: resolvedSetManualMap,
        });
        effectiveTotalRounds = Math.max(1, getInstallmentTotalRounds(setsPlan));

        const variantMap = options?.recallVariantQuestions;
        installmentPayload = {
          enabled: true,
          chunk_size: Math.max(1, installmentChunkSize),
          default_rounds_per_set: Math.max(1, installmentDefaultRounds),
          recall_mode: installmentRecallMode,
          recall_pool_count: Math.max(1, installmentRecallPoolCount),
          recall_twin_mode: options?.allowTwinRecall ? installmentRecallTwinMode : 'same',
          unlock_mode: installmentUnlockMode,
          show_recall_badge: installmentShowRecallBadge,
          sets: setsPlan,
          ...(variantMap && Object.keys(variantMap).length > 0
            ? { recall_variant_questions: variantMap }
            : {}),
        };
      }

      const normalizedManualDurations =
        !installmentEnabled && treasureTimeMode === 'manual' && finalDuration > 0
          ? Array.from({ length: Math.min(12, effectiveTotalRounds) }, (_, idx) =>
              treasureManualDurations[idx] && treasureManualDurations[idx] > 0
                ? treasureManualDurations[idx]
                : calculateRoundDuration(
                    finalDuration,
                    idx + 1,
                    'percent',
                    treasurePercentReduction
                  )
            )
          : undefined;

      return {
        enabled: true,
        total_rounds: effectiveTotalRounds,
        enable_shuffle: treasureShuffle,
        time_attack_mode: treasureTimeMode,
        base_duration_min: finalDuration,
        percent_reduction: treasurePercentReduction,
        manual_durations: normalizedManualDurations,
        variable_reductions:
          treasureTimeMode === 'variable_percent' ? treasureVariableReductions : undefined,
        installment: installmentPayload,
      };
    },
    [
      treasureEnabled,
      treasureRounds,
      treasureShuffle,
      treasureTimeMode,
      treasurePercentReduction,
      treasureManualDurations,
      treasureVariableReductions,
      installmentEnabled,
      installmentChunkSize,
      installmentDefaultRounds,
      installmentSetRounds,
      installmentRecallMode,
      installmentRecallPoolCount,
      installmentRecallTwinMode,
      installmentUnlockMode,
      installmentShowRecallBadge,
      installmentSetStartDurations,
      computeInstallmentPreview,
    ]
  );

  return {
    treasureEnabled,
    setTreasureEnabled,
    treasureRounds,
    setTreasureRounds,
    treasureShuffle,
    setTreasureShuffle,
    treasureTimeMode,
    setTreasureTimeMode,
    treasurePercentReduction,
    setTreasurePercentReduction,
    treasureManualDurations,
    setTreasureManualDurations,
    treasureVariableReductions,
    setTreasureVariableReductions,
    treasureTemplates,
    selectedTemplateId,
    setSelectedTemplateId,
    newTemplateNameInput,
    setNewTemplateNameInput,
    showSaveTemplateModal,
    setShowSaveTemplateModal,
    installmentEnabled,
    setInstallmentEnabled,
    installmentChunkSize,
    setInstallmentChunkSize,
    installmentDefaultRounds,
    setInstallmentDefaultRounds,
    installmentSetRounds,
    setInstallmentSetRounds,
    installmentSetStartDurations,
    setInstallmentSetStartDurations,
    installmentUniformStartInput,
    setInstallmentUniformStartInput,
    installmentRecallBonusMin,
    setInstallmentRecallBonusMin,
    installmentManualSetDurations,
    setInstallmentManualSetDurations,
    installmentRecallMode,
    setInstallmentRecallMode,
    installmentRecallPoolCount,
    setInstallmentRecallPoolCount,
    installmentRecallTwinMode,
    setInstallmentRecallTwinMode,
    installmentUnlockMode,
    setInstallmentUnlockMode,
    installmentShowRecallBadge,
    setInstallmentShowRecallBadge,
    applyTreasureTemplate,
    resetInstallmentPerExamOverrides,
    computeInstallmentPreview,
    populateManualDurationsFromBase,
    saveCurrentAsTemplate,
    deleteTreasureTemplate,
    buildTreasureConfigPayload,
  };
}

export type TreasureConfigState = ReturnType<typeof useTreasureConfigState>;
