import { NextResponse } from 'next/server';
import {
  getAdminSessionFromCookies,
  getResolvedPermissionsForSession,
} from '@/lib/teacherPermissionServer';

/**
 * GET /api/teachers/my-permissions
 * 현재 로그인된 교직원의 확정 역할(role) 및 메뉴별 권한 맵 반환
 * (서버 메모리 캐시 기반으로 Egress 최소화)
 */
export async function GET() {
  try {
    const session = await getAdminSessionFromCookies();
    if (!session || !session.adminName) {
      return NextResponse.json(
        { error: '인증되지 않은 요청입니다. (로그인 필요)' },
        { status: 401 }
      );
    }

    const { permissions, version, isSuperAdmin } =
      await getResolvedPermissionsForSession(session);

    return NextResponse.json({
      managerId: session.managerId,
      adminName: session.adminName,
      role: session.role,
      isSuperAdmin,
      permissions,
      version,
    });
  } catch (error: any) {
    console.error('my-permissions GET error:', error);
    return NextResponse.json(
      { error: error?.message || '권한 조회 중 오류가 발생했습니다.' },
      { status: 500 }
    );
  }
}
