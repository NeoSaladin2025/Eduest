import { createClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { verifyAdminToken, type AdminSessionPayload } from './authUtils';
import {
  compactTeacherPermissions,
  hasReadAccess,
  hasWriteAccess,
  resolveTeacherPermissions,
  type MenuPermissionLevel,
  type SparseTeacherPermissions,
  type TeacherMenuId,
  type TeacherMenuPermissionMap,
} from './teacherPermissions';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey =
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const supabase = createClient(supabaseUrl, supabaseKey);

const PERMISSIONS_DRIVE_ID = 'teacher_menu_permissions_data';
const CACHE_TTL_MS = 60 * 1000; // 60초 서버 메모리 캐시 (DB Egress 극소화)

export interface StoredPermissionsPayload {
  version: number;
  permissionsByManagerId: Record<string, SparseTeacherPermissions>;
  updated_at: string;
}

interface PermissionsMemoryCache {
  payload: StoredPermissionsPayload;
  fetchedAt: number;
}

const globalForPermCache = globalThis as unknown as {
  __eduestTeacherPermCache?: PermissionsMemoryCache;
};

/**
 * Supabase exam_library에서 단일 경량 JSON을 로드 (60초 메모리 캐시)
 */
export async function getAllTeacherPermissionsStore(
  forceRefresh: boolean = false
): Promise<StoredPermissionsPayload> {
  const now = Date.now();
  const cached = globalForPermCache.__eduestTeacherPermCache;
  if (!forceRefresh && cached && now - cached.fetchedAt < CACHE_TTL_MS) {
    return cached.payload;
  }

  try {
    const { data, error } = await supabase
      .from('exam_library')
      .select('file_data')
      .eq('drive_id', PERMISSIONS_DRIVE_ID)
      .maybeSingle();

    if (error || !data || !data.file_data) {
      const emptyPayload: StoredPermissionsPayload = {
        version: 1,
        permissionsByManagerId: {},
        updated_at: new Date().toISOString(),
      };
      globalForPermCache.__eduestTeacherPermCache = {
        payload: emptyPayload,
        fetchedAt: now,
      };
      return emptyPayload;
    }

    const parsed = JSON.parse(data.file_data);
    const sanitizedMap: Record<string, SparseTeacherPermissions> = {};
    const rawMap = parsed?.permissionsByManagerId;
    if (rawMap && typeof rawMap === 'object') {
      for (const [managerId, permObj] of Object.entries(rawMap)) {
        if (permObj && typeof permObj === 'object') {
          const compacted = compactTeacherPermissions(permObj as Record<string, unknown>);
          if (Object.keys(compacted).length > 0) {
            sanitizedMap[managerId] = compacted;
          }
        }
      }
    }

    const payload: StoredPermissionsPayload = {
      version: typeof parsed?.version === 'number' ? parsed.version : 1,
      permissionsByManagerId: sanitizedMap,
      updated_at: typeof parsed?.updated_at === 'string' ? parsed.updated_at : new Date().toISOString(),
    };

    globalForPermCache.__eduestTeacherPermCache = {
      payload,
      fetchedAt: now,
    };
    return payload;
  } catch (err) {
    console.error('Failed to load teacher menu permissions:', err);
    if (cached) return cached.payload;
    return {
      version: 1,
      permissionsByManagerId: {},
      updated_at: new Date().toISOString(),
    };
  }
}

/**
 * 특정 선생님의 권한 맵 저장 후 서버 캐시 즉시 갱신
 */
export async function saveTeacherPermissionsForManager(
  managerId: string,
  rawPermissions: Record<string, unknown>
): Promise<StoredPermissionsPayload> {
  const current = await getAllTeacherPermissionsStore(true);
  const compacted = compactTeacherPermissions(rawPermissions);

  const nextMap: Record<string, SparseTeacherPermissions> = {
    ...current.permissionsByManagerId,
  };

  if (Object.keys(compacted).length === 0) {
    delete nextMap[managerId];
  } else {
    nextMap[managerId] = compacted;
  }

  const nextPayload: StoredPermissionsPayload = {
    version: (current.version || 1) + 1,
    permissionsByManagerId: nextMap,
    updated_at: new Date().toISOString(),
  };

  const { error } = await supabase.from('exam_library').upsert(
    {
      drive_id: PERMISSIONS_DRIVE_ID,
      name: 'teacher_menu_permissions.json',
      type: 'file',
      grade: '공통',
      file_data: JSON.stringify(nextPayload),
      updated_at: nextPayload.updated_at,
    },
    { onConflict: 'drive_id' }
  );

  if (error) {
    throw new Error(`권한 저장 실패: ${error.message}`);
  }

  globalForPermCache.__eduestTeacherPermCache = {
    payload: nextPayload,
    fetchedAt: Date.now(),
  };

  return nextPayload;
}

/**
 * 선생님 계정 삭제 시 권한 맵에서도 정리
 */
export async function removeTeacherPermissionsForManager(managerId: string): Promise<void> {
  const current = await getAllTeacherPermissionsStore(true);
  if (!(managerId in current.permissionsByManagerId)) return;

  const nextMap = { ...current.permissionsByManagerId };
  delete nextMap[managerId];

  const nextPayload: StoredPermissionsPayload = {
    version: (current.version || 1) + 1,
    permissionsByManagerId: nextMap,
    updated_at: new Date().toISOString(),
  };

  const { error } = await supabase.from('exam_library').upsert(
    {
      drive_id: PERMISSIONS_DRIVE_ID,
      name: 'teacher_menu_permissions.json',
      type: 'file',
      grade: '공통',
      file_data: JSON.stringify(nextPayload),
      updated_at: nextPayload.updated_at,
    },
    { onConflict: 'drive_id' }
  );

  if (!error) {
    globalForPermCache.__eduestTeacherPermCache = {
      payload: nextPayload,
      fetchedAt: Date.now(),
    };
  }
}

export async function getAdminSessionFromCookies(): Promise<AdminSessionPayload | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get('admin_session_token')?.value;
  return verifyAdminToken(token);
}

export async function getResolvedPermissionsForSession(
  session: AdminSessionPayload
): Promise<{ permissions: TeacherMenuPermissionMap; version: number; isSuperAdmin: boolean }> {
  const isSuperAdmin = session.role === 'SUPER_ADMIN';
  if (isSuperAdmin) {
    return {
      permissions: resolveTeacherPermissions(null, true),
      version: 0,
      isSuperAdmin: true,
    };
  }

  const store = await getAllTeacherPermissionsStore(false);
  const sparse = store.permissionsByManagerId[session.managerId];
  return {
    permissions: resolveTeacherPermissions(sparse, false),
    version: store.version,
    isSuperAdmin: false,
  };
}

export type PermissionCheckResult =
  | {
      ok: true;
      session: AdminSessionPayload;
      isSuperAdmin: boolean;
      level: MenuPermissionLevel;
      permissions: TeacherMenuPermissionMap;
    }
  | {
      ok: false;
      response: NextResponse;
    };

/**
 * 단일 메뉴에 대한 교직원 인증 + 읽기/쓰기 권한 검증
 */
export async function requireMenuPermission(
  menuId: TeacherMenuId,
  required: 'read' | 'write'
): Promise<PermissionCheckResult> {
  const session = await getAdminSessionFromCookies();
  if (!session || !session.adminName) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: '인증되지 않은 요청입니다. (로그인 필요)' },
        { status: 401 }
      ),
    };
  }

  const { permissions, isSuperAdmin } = await getResolvedPermissionsForSession(session);
  const actualLevel = permissions[menuId];

  const allowed =
    required === 'write' ? hasWriteAccess(actualLevel) : hasReadAccess(actualLevel);

  if (!allowed) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error:
            required === 'write'
              ? '이 메뉴에 대한 수정(쓰기) 권한이 없습니다. (보기 전용 또는 접근 제한)'
              : '이 메뉴에 대한 접근 권한이 없습니다.',
        },
        { status: 403 }
      ),
    };
  }

  return {
    ok: true,
    session,
    isSuperAdmin,
    level: actualLevel,
    permissions,
  };
}

/**
 * 여러 메뉴가 공용으로 사용하는 API용 권한 검증 (하나라도 충족하면 허용)
 */
export async function requireAnyMenuPermission(
  checks: Array<{ menuId: TeacherMenuId; required: 'read' | 'write' }>
): Promise<
  | {
      ok: true;
      session: AdminSessionPayload;
      isSuperAdmin: boolean;
      permissions: TeacherMenuPermissionMap;
    }
  | { ok: false; response: NextResponse }
> {
  const session = await getAdminSessionFromCookies();
  if (!session || !session.adminName) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: '인증되지 않은 요청입니다. (로그인 필요)' },
        { status: 401 }
      ),
    };
  }

  const { permissions, isSuperAdmin } = await getResolvedPermissionsForSession(session);
  const allowed = checks.some(({ menuId, required }) => {
    const level = permissions[menuId];
    return required === 'write' ? hasWriteAccess(level) : hasReadAccess(level);
  });

  if (!allowed) {
    const needsWrite = checks.some((c) => c.required === 'write');
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: needsWrite
            ? '이 기능에 대한 수정(쓰기) 권한이 없습니다.'
            : '이 기능에 대한 접근 권한이 없습니다.',
        },
        { status: 403 }
      ),
    };
  }

  return {
    ok: true,
    session,
    isSuperAdmin,
    permissions,
  };
}

/**
 * 최고 관리자 전용 검증
 */
export async function requireSuperAdmin(): Promise<
  | { ok: true; session: AdminSessionPayload }
  | { ok: false; response: NextResponse }
> {
  const session = await getAdminSessionFromCookies();
  if (!session || !session.adminName) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: '인증되지 않은 요청입니다. (로그인 필요)' },
        { status: 401 }
      ),
    };
  }
  if (session.role !== 'SUPER_ADMIN') {
    return {
      ok: false,
      response: NextResponse.json(
        { error: '최고 관리자(SUPER_ADMIN) 전용 기능입니다.' },
        { status: 403 }
      ),
    };
  }
  return { ok: true, session };
}
