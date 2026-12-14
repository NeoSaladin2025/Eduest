import { createClient, SupabaseClient } from '@supabase/supabase-js';
import {
  getResetArchivesByStudentDb,
  getSubmissionsByStudentDb,
} from '@/lib/test2DbStore';

function getServerSupabase(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
  return createClient(url, key);
}

export type QuestionSolveSource = 'test' | 'worksheet' | 'descriptive_grade';

export interface QuestionSolveEvent {
  event_id: string;
  source: QuestionSolveSource;
  source_title: string;
  drive_id: string;
  canonical_key: string;
  is_correct: boolean;
  solved_at: string;
}

export interface StudentQuestionRecord {
  student_id: string;
  canonical_key: string;
  correct_count: number;
  wrong_count: number;
  last_is_correct: boolean | null;
  last_solved_at: string | null;
  recent_events: QuestionSolveEvent[];
  updated_at?: string;
}

const MAX_RECENT_EVENTS = 10;

function mergeEventsIntoRecord(
  studentId: string,
  canonicalKey: string,
  existing: StudentQuestionRecord | undefined,
  incomingEvents: QuestionSolveEvent[]
): StudentQuestionRecord {
  // 기존 recent_events 와 새 이벤트를 event_id 기준으로 중복 없이 병합
  const existingEvents = Array.isArray(existing?.recent_events)
    ? existing!.recent_events
    : [];
  const existingMap = new Map<string, QuestionSolveEvent>();
  existingEvents.forEach((ev) => {
    if (ev?.event_id) existingMap.set(ev.event_id, ev);
  });

  let correctDelta = 0;
  let wrongDelta = 0;

  for (const ev of incomingEvents) {
    const prevEv = existingMap.get(ev.event_id);
    if (prevEv) {
      // 이미 동일 event_id가 기록된 경우 정·오답 변경 시에만 카운터 보정
      if (prevEv.is_correct !== ev.is_correct) {
        if (ev.is_correct) {
          correctDelta += 1;
          wrongDelta -= 1;
        } else {
          correctDelta -= 1;
          wrongDelta += 1;
        }
      }
      existingMap.set(ev.event_id, ev);
    } else {
      if (ev.is_correct) correctDelta += 1;
      else wrongDelta += 1;
      existingMap.set(ev.event_id, ev);
    }
  }

  const allSorted = Array.from(existingMap.values()).sort(
    (a, b) => new Date(b.solved_at).getTime() - new Date(a.solved_at).getTime()
  );
  const cappedEvents = allSorted.slice(0, MAX_RECENT_EVENTS);

  const correctCount = Math.max(0, (existing?.correct_count || 0) + correctDelta);
  const wrongCount = Math.max(0, (existing?.wrong_count || 0) + wrongDelta);
  const latest = allSorted[0] || null;

  const existingLastMs = existing?.last_solved_at
    ? new Date(existing.last_solved_at).getTime()
    : 0;
  const latestMs = latest ? new Date(latest.solved_at).getTime() : 0;

  return {
    student_id: studentId,
    canonical_key: canonicalKey,
    correct_count: correctCount,
    wrong_count: wrongCount,
    last_is_correct:
      latest && latestMs >= existingLastMs
        ? latest.is_correct
        : existing?.last_is_correct ?? null,
    last_solved_at:
      latest && latestMs >= existingLastMs
        ? latest.solved_at
        : existing?.last_solved_at ?? null,
    recent_events: cappedEvents,
    updated_at: new Date().toISOString(),
  };
}

/**
 * 멱등성(event_id)을 보장하며 학생별 문항 정·오답 원장에 이벤트를 누적 저장
 */
export async function recordSolveEventsToLedgerDb(
  studentId: string,
  events: QuestionSolveEvent[]
): Promise<void> {
  if (!studentId || !Array.isArray(events) || events.length === 0) return;

  const grouped = new Map<string, QuestionSolveEvent[]>();
  for (const ev of events) {
    const key = ev.canonical_key || ev.drive_id;
    if (!key) continue;
    const list = grouped.get(key) || [];
    list.push({ ...ev, canonical_key: key });
    grouped.set(key, list);
  }

  if (grouped.size === 0) return;

  const sb = getServerSupabase();
  const keys = Array.from(grouped.keys());

  const { data: existingRows, error: fetchErr } = await sb
    .from('student_question_ledger')
    .select('*')
    .eq('student_id', studentId)
    .in('canonical_key', keys);

  if (fetchErr) {
    throw new Error(`원장 기존 행 조회 실패: ${fetchErr.message}`);
  }

  const existingByKey = new Map<string, StudentQuestionRecord>();
  (existingRows || []).forEach((row: any) => {
    existingByKey.set(row.canonical_key, row as StudentQuestionRecord);
  });

  const upserts: StudentQuestionRecord[] = [];
  for (const [key, evList] of grouped.entries()) {
    upserts.push(mergeEventsIntoRecord(studentId, key, existingByKey.get(key), evList));
  }

  for (let i = 0; i < upserts.length; i += 200) {
    const chunk = upserts.slice(i, i + 200);
    const { error: upErr } = await sb
      .from('student_question_ledger')
      .upsert(chunk, { onConflict: 'student_id,canonical_key' });
    if (upErr) throw new Error(`원장 업서트 실패: ${upErr.message}`);
  }

  const nowIso = new Date().toISOString();
  await sb.from('student_question_ledger_meta').upsert(
    {
      student_id: studentId,
      last_event_at: nowIso,
      updated_at: nowIso,
    },
    { onConflict: 'student_id' }
  );
}

/**
 * 학생별 최초 1회 과거 시험 제출 및 리셋 이력을 원장으로 백필 (이후 재스캔 없음)
 */
export async function ensureStudentLedgerBackfilledDb(studentId: string): Promise<string> {
  const sb = getServerSupabase();
  const { data: meta } = await sb
    .from('student_question_ledger_meta')
    .select('backfilled_at, last_event_at')
    .eq('student_id', studentId)
    .maybeSingle();

  if (meta?.backfilled_at) {
    return meta.last_event_at || meta.backfilled_at;
  }

  const [submissions, resetArchives] = await Promise.all([
    getSubmissionsByStudentDb(studentId),
    getResetArchivesByStudentDb(studentId),
  ]);

  const events: QuestionSolveEvent[] = [];

  function collectFromSubmission(sub: any, prefix: string) {
    const examTitle = sub.exam_title || '시험';
    const isWorksheet =
      typeof examTitle === 'string' && examTitle.includes('[학습지]');
    const source: QuestionSolveSource = isWorksheet ? 'worksheet' : 'test';

    const rounds = Array.isArray(sub.round_history) && sub.round_history.length > 0
      ? sub.round_history
      : [
          {
            round: sub.current_round || 1,
            submitted_at: sub.submitted_at,
            answers: sub.answers || {},
          },
        ];

    rounds.forEach((rh: any, rIdx: number) => {
      const solvedAt = rh.submitted_at || sub.submitted_at || new Date().toISOString();
      const roundTag = rh.set_index !== undefined
        ? `s${rh.set_index}r${rh.set_round || 1}`
        : `r${rh.round || rIdx + 1}`;
      const ansMap = rh.answers || {};
      for (const [qId, ans] of Object.entries<any>(ansMap)) {
        if (!ans || (ans.is_correct !== true && ans.is_correct !== false)) continue;
        const driveId = ans.solution_drive_id || '';
        if (!driveId) continue;
        events.push({
          event_id: `${prefix}_${sub.exam_id}_${roundTag}_${qId}`,
          source,
          source_title: examTitle,
          drive_id: driveId,
          canonical_key: driveId,
          is_correct: ans.is_correct === true,
          solved_at: solvedAt,
        });
      }
    });
  }

  submissions.forEach((s) => collectFromSubmission(s, 'sub'));
  resetArchives.forEach((ra, idx) => collectFromSubmission(ra, `rst${idx}`));

  if (events.length > 0) {
    await recordSolveEventsToLedgerDb(studentId, events);
  }

  const nowIso = new Date().toISOString();
  await sb.from('student_question_ledger_meta').upsert(
    {
      student_id: studentId,
      backfilled_at: nowIso,
      last_event_at: nowIso,
      updated_at: nowIso,
    },
    { onConflict: 'student_id' }
  );

  return nowIso;
}

/**
 * 교사용 학생별 원장 조회:
 * - sinceIso 이후 변경분 없으면 upToDate: true 반환 (Egress ~300B)
 * - sinceIso 이후 변경분이 있으면 updated_at > sinceIso 인 바뀐 행만 delta: true로 반환
 * - includeRecentEvents: false(기본)면 바둑판 렌더용 카운트만 반환해 Egress 7배 절감
 */
export async function getStudentLedgerForTeacherDb(
  studentId: string,
  sinceIso?: string | null,
  options?: { includeRecentEvents?: boolean }
): Promise<{
  upToDate: boolean;
  delta: boolean;
  lastEventAt: string;
  records: Record<string, StudentQuestionRecord & { recent_events_loaded?: boolean }> | null;
}> {
  const lastEventAt = await ensureStudentLedgerBackfilledDb(studentId);
  const includeRecent = options?.includeRecentEvents === true;

  if (sinceIso && lastEventAt && new Date(lastEventAt).getTime() <= new Date(sinceIso).getTime()) {
    return {
      upToDate: true,
      delta: false,
      lastEventAt,
      records: null,
    };
  }

  const sb = getServerSupabase();
  const selectCols = includeRecent
    ? 'canonical_key, correct_count, wrong_count, last_is_correct, last_solved_at, recent_events'
    : 'canonical_key, correct_count, wrong_count, last_is_correct, last_solved_at';

  let query = sb
    .from('student_question_ledger')
    .select(selectCols)
    .eq('student_id', studentId);

  const isDelta = Boolean(sinceIso);
  if (sinceIso) {
    query = query.gt('updated_at', sinceIso);
  }

  const { data, error } = await query;

  if (error) {
    throw new Error(`학생 원장 조회 실패: ${error.message}`);
  }

  const records: Record<string, StudentQuestionRecord & { recent_events_loaded?: boolean }> = {};
  (data || []).forEach((row: any) => {
    records[row.canonical_key] = {
      student_id: studentId,
      canonical_key: row.canonical_key,
      correct_count: Number(row.correct_count) || 0,
      wrong_count: Number(row.wrong_count) || 0,
      last_is_correct: row.last_is_correct ?? null,
      last_solved_at: row.last_solved_at ?? null,
      recent_events: includeRecent && Array.isArray(row.recent_events) ? row.recent_events : [],
      recent_events_loaded: includeRecent,
    };
  });

  return {
    upToDate: false,
    delta: isDelta,
    lastEventAt,
    records,
  };
}

/**
 * 교사용 단일 문항 상세 이력(recent_events) 지연 조회 (~1KB)
 */
export async function getSingleStudentQuestionDetailDb(
  studentId: string,
  canonicalKey: string
): Promise<(StudentQuestionRecord & { recent_events_loaded: boolean }) | null> {
  if (!studentId || !canonicalKey) return null;
  const sb = getServerSupabase();
  const { data, error } = await sb
    .from('student_question_ledger')
    .select('canonical_key, correct_count, wrong_count, last_is_correct, last_solved_at, recent_events')
    .eq('student_id', studentId)
    .eq('canonical_key', canonicalKey)
    .maybeSingle();

  if (error) {
    throw new Error(`문항 상세 이력 조회 실패: ${error.message}`);
  }
  if (!data) return null;

  return {
    student_id: studentId,
    canonical_key: data.canonical_key,
    correct_count: Number(data.correct_count) || 0,
    wrong_count: Number(data.wrong_count) || 0,
    last_is_correct: data.last_is_correct ?? null,
    last_solved_at: data.last_solved_at ?? null,
    recent_events: Array.isArray(data.recent_events) ? data.recent_events : [],
    recent_events_loaded: true,
  };
}
