import { NextResponse } from 'next/server';
import {
  getAllTeacherPermissionsStore,
  requireSuperAdmin,
  saveTeacherPermissionsForManager,
} from '@/lib/teacherPermissionServer';
import {
  resolveTeacherPermissions,
  type TeacherMenuPermissionMap,
} from '@/lib/teacherPermissions';

/**
 * GET /api/teachers/permissions
 * 최고 관리자(SUPER_ADMIN) 전용: 전체 또는 특정 선생님의 메뉴 권한 조회
 */
export async function GET(req: Request) {
  try {
    const auth = await requireSuperAdmin();
    if (!auth.ok) return auth.response;

    const { searchParams } = new URL(req.url);
    const managerId = searchParams.get('managerId');

    const store = await getAllTeacherPermissionsStore(false);

    if (managerId) {
      return NextResponse.json({
        managerId,
        permissions: resolveTeacherPermissions(
          store.permissionsByManagerId[managerId],
          false
        ),
        version: store.version,
      });
    }

    const resolvedByManagerId: Record<string, TeacherMenuPermissionMap> = {};
    for (const [id, sparse] of Object.entries(store.permissionsByManagerId)) {
      resolvedByManagerId[id] = resolveTeacherPermissions(sparse, false);
    }

    return NextResponse.json({
      permissionsByManagerId: store.permissionsByManagerId,
      resolvedByManagerId,
      version: store.version,
      updated_at: store.updated_at,
    });
  } catch (error: any) {
    console.error('permissions GET error:', error);
    return NextResponse.json(
      { error: error?.message || '권한 목록을 불러오지 못했습니다.' },
      { status: 500 }
    );
  }
}

/**
 * PUT /api/teachers/permissions
 * 최고 관리자(SUPER_ADMIN) 전용: 특정 선생님의 메뉴 권한 저장
 */
export async function PUT(req: Request) {
  try {
    const auth = await requireSuperAdmin();
    if (!auth.ok) return auth.response;

    const body = await req.json();
    const managerId = typeof body?.managerId === 'string' ? body.managerId.trim() : '';
    const rawPermissions = body?.permissions;

    if (!managerId) {
      return NextResponse.json(
        { error: '대상 선생님 ID(managerId)가 필요합니다.' },
        { status: 400 }
      );
    }

    if (!rawPermissions || typeof rawPermissions !== 'object') {
      return NextResponse.json(
        { error: '저장할 권한 데이터가 올바르지 않습니다.' },
        { status: 400 }
      );
    }

    const updatedStore = await saveTeacherPermissionsForManager(
      managerId,
      rawPermissions as Record<string, unknown>
    );

    return NextResponse.json({
      success: true,
      managerId,
      permissions: resolveTeacherPermissions(
        updatedStore.permissionsByManagerId[managerId],
        false
      ),
      sparsePermissions: updatedStore.permissionsByManagerId[managerId] || {},
      version: updatedStore.version,
    });
  } catch (error: any) {
    console.error('permissions PUT error:', error);
    return NextResponse.json(
      { error: error?.message || '권한 저장 중 오류가 발생했습니다.' },
      { status: 500 }
    );
  }
}
