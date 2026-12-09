'use client';

import React from 'react';
import Link from 'next/link';
import { ShieldCheck, ArrowLeft, KeyRound, GraduationCap } from 'lucide-react';

export default function LoginPage() {
  return (
    <div className="min-h-screen bg-[#06070c] text-white flex items-center justify-center p-6 relative overflow-hidden font-sans">
      <div className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[560px] h-[560px] bg-indigo-600/15 blur-[150px] rounded-full z-0" />

      <Link
        href="/"
        className="absolute top-8 left-8 flex items-center gap-2 text-slate-400 hover:text-white transition-all group z-20"
      >
        <div className="p-2 rounded-full bg-white/5 border border-white/10 group-hover:bg-white/10 transition-colors">
          <ArrowLeft className="w-4 h-4 group-hover:-translate-x-0.5 transition-transform" />
        </div>
        <span className="text-sm font-bold">메인 대문으로 돌아가기</span>
      </Link>

      <main className="relative z-10 w-full max-w-[440px]">
        <div className="bg-white/[0.04] backdrop-blur-2xl border border-white/10 p-8 sm:p-10 rounded-3xl shadow-2xl relative overflow-hidden">
          <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-transparent via-indigo-500/60 to-transparent" />

          <div className="text-center mb-7">
            <div className="inline-flex items-center justify-center w-14 h-14 bg-indigo-500/15 rounded-2xl mb-4 border border-indigo-400/25">
              <GraduationCap className="w-7 h-7 text-indigo-300" />
            </div>
            <h1 className="text-3xl font-black tracking-tight mb-1">
              EDU<span className="text-indigo-400">EST</span>
            </h1>
            <p className="text-slate-400 text-[11px] tracking-[0.22em] uppercase font-bold">
              Student &amp; Teacher Portal
            </p>
          </div>

          <div className="bg-white/[0.04] border border-white/10 rounded-2xl p-5 mb-6 space-y-3">
            <div className="flex items-start gap-3">
              <KeyRound className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <h2 className="text-sm font-black text-white mb-1">재원생 학습실 접속 안내</h2>
                <p className="text-xs text-slate-300 leading-relaxed">
                  에듀이스트 학생 계정은 학원 내부에서 발급됩니다. 선생님께 전달받은{' '}
                  <strong className="text-white">학생 고유 접속 링크</strong>와{' '}
                  <strong className="text-emerald-300">4자리 PIN 번호</strong>로 바로 입장해 주세요.
                </p>
              </div>
            </div>
          </div>

          <Link
            href="/"
            className="w-full flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-500 text-white py-3.5 rounded-2xl font-black text-sm transition-all active:scale-[0.98] shadow-[0_0_25px_rgba(79,70,229,0.35)]"
          >
            <ShieldCheck className="w-4 h-4" />
            <span>선생님 로그인 화면(메인)으로 이동</span>
          </Link>

          <div className="mt-7 flex justify-center">
            <div className="flex items-center gap-2 px-3.5 py-1.5 bg-emerald-500/5 border border-emerald-500/20 rounded-full">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              <span className="text-[10px] font-bold text-emerald-400/90 uppercase tracking-widest">
                EDUEST Secure Access
              </span>
            </div>
          </div>
        </div>

        <p className="mt-6 text-center text-slate-600 text-[11px]">
          © 2026 EDUEST. All rights reserved.
        </p>
      </main>
    </div>
  );
}
