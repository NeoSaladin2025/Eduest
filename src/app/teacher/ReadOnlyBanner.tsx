'use client';

import React from 'react';
import { Lock } from 'lucide-react';

interface ReadOnlyBannerProps {
  menuLabel: string;
}

export default function ReadOnlyBanner({ menuLabel }: ReadOnlyBannerProps) {
  return (
    <div className="bg-amber-50/95 border-b border-amber-200 px-4 md:px-7 py-2.5 flex items-center justify-between gap-3 shrink-0 select-none">
      <div className="flex items-center gap-2 text-xs font-bold text-amber-900">
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-200/80 text-amber-900 text-[11px] font-black shrink-0">
          <Lock size={12} />
          읽기 전용 모드
        </span>
        <span className="text-amber-800">
          현재 <strong className="font-black">‘{menuLabel}’</strong> 메뉴는 보기만 가능합니다. 수정이 필요하면 원장님께 권한을 요청하세요.
        </span>
      </div>
    </div>
  );
}
