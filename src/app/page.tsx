'use client';

import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import {
  ChevronRight,
  ShieldCheck,
  X,
  Lock,
  User,
  FileSpreadsheet,
  Target,
  Activity,
  GraduationCap,
  Sparkles,
  KeyRound,
} from 'lucide-react';

export default function LandingPage() {
  const router = useRouter();

  // 교직원 로그인 모달 및 입력 상태
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [adminName, setAdminName] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!isModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsModalOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isModalOpen]);

  // 교직원 로그인 처리 (서버 서명 HttpOnly 세션 쿠키 발급)
  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);

    try {
      const res = await fetch('/api/auth/teacher-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: adminName.trim(),
          password: password.trim(),
        }),
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        alert(data.error || '등록된 성함 또는 계정 ID와 비밀번호를 확인해 주세요.');
        setLoading(false);
        return;
      }

      localStorage.setItem('currentAdminName', data.adminName);
      localStorage.setItem('currentAdminRole', data.role || 'TEACHER');

      router.push('/teacher');
    } catch (err) {
      console.error(err);
      alert('접속 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#06070c] text-white font-sans selection:bg-indigo-500/30 overflow-x-hidden flex flex-col relative">
      {/* 배경: 미세 좌표 격자 + 인디고 오로라 글로우 */}
      <div
        className="pointer-events-none fixed inset-0 z-0 opacity-[0.18]"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(129,140,248,0.16) 1px, transparent 1px), linear-gradient(to bottom, rgba(129,140,248,0.16) 1px, transparent 1px)',
          backgroundSize: '56px 56px',
          maskImage: 'radial-gradient(ellipse 75% 65% at 50% 28%, #000 45%, transparent 100%)',
          WebkitMaskImage: 'radial-gradient(ellipse 75% 65% at 50% 28%, #000 45%, transparent 100%)',
        }}
      />
      <div className="pointer-events-none fixed -top-32 left-1/2 -translate-x-1/2 w-[820px] h-[460px] bg-indigo-600/20 blur-[140px] rounded-full z-0" />
      <div className="pointer-events-none fixed top-40 right-0 w-[420px] h-[420px] bg-violet-600/10 blur-[140px] rounded-full z-0" />

      {/* 상단 글래스 네비게이션 바 */}
      <header className="sticky top-0 w-full z-40 border-b border-white/[0.07] bg-[#06070c]/80 backdrop-blur-xl">
        <div className="max-w-6xl mx-auto px-6 sm:px-8 h-18 flex items-center justify-between">
          <div className="flex items-center gap-3">
            {/* EDUEST 기하 심볼 */}
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-500/25 to-violet-500/20 border border-indigo-400/30 flex items-center justify-center shadow-[0_0_20px_rgba(99,102,241,0.2)]">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path
                  d="M12 3L21 19H3L12 3Z"
                  stroke="#A5B4FC"
                  strokeWidth="1.75"
                  strokeLinejoin="round"
                />
                <path
                  d="M6.5 15.5C8.5 11.5 15.5 11.5 17.5 15.5"
                  stroke="#34D399"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                />
                <circle cx="12" cy="9.5" r="1.4" fill="#C4B5FD" />
              </svg>
            </div>
            <div className="flex items-baseline gap-2.5">
              <span className="text-xl font-black tracking-tight text-white">
                EDU<span className="text-indigo-400">EST</span>
              </span>
              <span className="hidden sm:inline-block text-[10px] font-bold tracking-[0.18em] uppercase text-slate-400 border border-white/10 bg-white/[0.03] px-2 py-0.5 rounded-full">
                Smart Math Platform
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setIsModalOpen(true)}
            className="flex items-center gap-2 px-4 py-2 rounded-xl border border-white/15 bg-white/[0.04] hover:bg-white/[0.1] hover:border-indigo-400/50 text-xs sm:text-sm font-bold text-slate-200 hover:text-white transition-all cursor-pointer active:scale-95"
          >
            <ShieldCheck className="w-4 h-4 text-indigo-400" />
            <span>선생님 로그인</span>
          </button>
        </div>
      </header>

      {/* 메인 히어로 + 4대 핵심 기능 섹션 */}
      <main className="relative z-10 flex-1 flex flex-col justify-center max-w-6xl w-full mx-auto px-6 sm:px-8 pt-16 sm:pt-22 pb-16">
        {/* 히어로 배경 수학 곡선 장식 */}
        <svg
          className="pointer-events-none hidden md:block absolute top-8 left-1/2 -translate-x-1/2 w-[920px] h-[340px] opacity-25"
          viewBox="0 0 920 340"
          fill="none"
          aria-hidden="true"
        >
          <path d="M 30 240 Q 170 40 310 240" stroke="url(#curveGradL)" strokeWidth="1.2" />
          <path d="M 610 100 Q 750 300 890 100" stroke="url(#curveGradR)" strokeWidth="1.2" />
          <line x1="20" y1="240" x2="320" y2="240" stroke="#4F46E5" strokeOpacity="0.35" strokeDasharray="4 4" />
          <line x1="600" y1="100" x2="900" y2="100" stroke="#8B5CF6" strokeOpacity="0.35" strokeDasharray="4 4" />
          <defs>
            <linearGradient id="curveGradL" x1="30" y1="240" x2="310" y2="240" gradientUnits="userSpaceOnUse">
              <stop stopColor="#6366F1" stopOpacity="0" />
              <stop offset="0.5" stopColor="#818CF8" stopOpacity="0.9" />
              <stop offset="1" stopColor="#6366F1" stopOpacity="0" />
            </linearGradient>
            <linearGradient id="curveGradR" x1="610" y1="100" x2="890" y2="100" gradientUnits="userSpaceOnUse">
              <stop stopColor="#8B5CF6" stopOpacity="0" />
              <stop offset="0.5" stopColor="#A78BFA" stopOpacity="0.9" />
              <stop offset="1" stopColor="#8B5CF6" stopOpacity="0" />
            </linearGradient>
          </defs>
        </svg>

        <div className="relative text-center flex flex-col items-center max-w-3xl mx-auto">
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-indigo-500/10 border border-indigo-400/25 text-indigo-200 text-xs font-bold mb-7">
            <Sparkles className="w-3.5 h-3.5 text-indigo-400" />
            <span>에듀이스트 통합 학습 · 평가 운영 시스템</span>
          </div>

          <h1 className="text-4xl sm:text-6xl font-black tracking-tight leading-[1.18] text-white mb-6">
            수학을 가장 체계적으로
            <br />
            배우는 공간,{' '}
            <span className="text-transparent bg-clip-text bg-gradient-to-r from-indigo-300 via-white to-violet-300">
              EDUEST
            </span>
          </h1>

          <p className="text-sm sm:text-base text-slate-400 leading-relaxed max-w-xl mb-9">
            맞춤 출제와 오답 클리닉, 실시간 학습 관제까지
            <br className="hidden sm:inline" /> 선생님과 학생을 하나로 잇는 에듀이스트 스마트 수학 플랫폼입니다.
          </p>

          <button
            type="button"
            onClick={() => setIsModalOpen(true)}
            className="group inline-flex items-center gap-2.5 px-8 py-4 rounded-2xl bg-indigo-600 hover:bg-indigo-500 text-white text-base font-black shadow-[0_0_35px_rgba(79,70,229,0.45)] hover:shadow-[0_0_45px_rgba(99,102,241,0.65)] transition-all cursor-pointer active:scale-95"
          >
            <span>선생님 포털 로그인</span>
            <ChevronRight className="w-5 h-5 group-hover:translate-x-0.5 transition-transform" />
          </button>

          <div className="mt-5 inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white/[0.03] border border-white/[0.08] text-xs text-slate-400">
            <KeyRound className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span>
              재원생은 선생님께 전달받은 <strong className="text-slate-200">고유 학습실 링크</strong>로 바로 접속해 주세요.
            </span>
          </div>
        </div>

        {/* 4대 핵심 기능 다크 글래스 카드 */}
        <section aria-label="EDUEST 주요 기능" className="mt-16 sm:mt-20 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="group rounded-2xl bg-white/[0.03] hover:bg-white/[0.05] border border-white/[0.08] hover:border-indigo-400/35 p-5 transition-all">
            <div className="w-10 h-10 rounded-xl bg-indigo-500/15 border border-indigo-400/25 flex items-center justify-center text-indigo-300 mb-4">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <h2 className="text-sm font-black text-white mb-1.5">맞춤 출제 &amp; 인쇄 스튜디오</h2>
            <p className="text-xs text-slate-400 leading-relaxed">
              문제은행·교재 구성부터 학생별 개별 스테이플 A4 시험지 및 PDF 출력까지 한 번에 처리합니다.
            </p>
          </div>

          <div className="group rounded-2xl bg-white/[0.03] hover:bg-white/[0.05] border border-white/[0.08] hover:border-violet-400/35 p-5 transition-all">
            <div className="w-10 h-10 rounded-xl bg-violet-500/15 border border-violet-400/25 flex items-center justify-center text-violet-300 mb-4">
              <Target className="w-5 h-5" />
            </div>
            <h2 className="text-sm font-black text-white mb-1.5">오답 클리닉 &amp; 반복 훈련</h2>
            <p className="text-xs text-slate-400 leading-relaxed">
              틀린 문항 기반 변형 출제와 단계별 타임어택 반복 훈련으로 취약 단원을 빈틈없이 보완합니다.
            </p>
          </div>

          <div className="group rounded-2xl bg-white/[0.03] hover:bg-white/[0.05] border border-white/[0.08] hover:border-emerald-400/35 p-5 transition-all">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-400/25 flex items-center justify-center text-emerald-300 mb-4">
              <Activity className="w-5 h-5" />
            </div>
            <h2 className="text-sm font-black text-white mb-1.5">실시간 학습 · 시험 관제</h2>
            <p className="text-xs text-slate-400 leading-relaxed">
              화면 이탈 방지 시험 감독과 학습 집중도 모니터링, 가정학습 분석으로 세밀하게 관리합니다.
            </p>
          </div>

          <div className="group rounded-2xl bg-white/[0.03] hover:bg-white/[0.05] border border-white/[0.08] hover:border-sky-400/35 p-5 transition-all">
            <div className="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-400/25 flex items-center justify-center text-sky-300 mb-4">
              <GraduationCap className="w-5 h-5" />
            </div>
            <h2 className="text-sm font-black text-white mb-1.5">개인별 1:1 스마트 포털</h2>
            <p className="text-xs text-slate-400 leading-relaxed">
              고유 URL과 4자리 PIN 보안 접속으로 시험 응시, 숙제, 오답 복습, 인강을 편리하게 이용합니다.
            </p>
          </div>
        </section>
      </main>

      {/* 공식 푸터 */}
      <footer className="relative z-10 border-t border-white/[0.07] bg-[#06070c]/90">
        <div className="max-w-6xl mx-auto px-6 sm:px-8 py-5 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
          <div className="flex items-center gap-2">
            <span className="font-black text-slate-300">EDUEST</span>
            <span>© 2026 EDUEST. All rights reserved.</span>
          </div>
          <div className="flex items-center gap-3">
            <span>교직원 및 재원생 전용 학습 시스템</span>
            <span className="inline-flex items-center gap-1.5 text-emerald-400/90 font-semibold">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              Operational
            </span>
          </div>
        </div>
      </footer>

      {/* 교직원 전용 로그인 모달 */}
      {isModalOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-6">
          <div
            className="absolute inset-0 bg-black/80 backdrop-blur-sm"
            onClick={() => setIsModalOpen(false)}
          />

          <div className="relative w-full max-w-md bg-[#0f111a] border border-white/15 rounded-3xl p-8 sm:p-9 shadow-2xl animate-in fade-in zoom-in duration-200">
            <button
              type="button"
              onClick={() => setIsModalOpen(false)}
              className="absolute top-5 right-5 text-slate-500 hover:text-white transition-colors cursor-pointer"
              aria-label="닫기"
            >
              <X size={22} />
            </button>

            <div className="text-center mb-7">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-500/15 border border-indigo-400/25 text-indigo-300 text-[11px] font-extrabold tracking-wider uppercase mb-3">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>EDUEST TEACHER</span>
              </div>
              <h2 className="text-2xl font-black tracking-tight text-white mb-1.5">선생님 로그인</h2>
              <p className="text-slate-400 text-xs sm:text-sm">
                등록된 선생님 성함 또는 계정 ID로 인증해 주세요.
              </p>
            </div>

            <form onSubmit={handleAdminLogin} className="space-y-3.5">
              <div className="relative">
                <User className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
                <input
                  type="text"
                  placeholder="선생님 성함 또는 계정 ID"
                  value={adminName}
                  onChange={(e) => setAdminName(e.target.value)}
                  className="w-full bg-white/[0.06] border border-white/15 rounded-2xl py-3.5 pl-11 pr-4 text-sm text-white focus:outline-none focus:border-indigo-400 transition-colors placeholder:text-slate-500"
                  required
                  autoFocus
                />
              </div>
              <div className="relative">
                <Lock className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
                <input
                  type="password"
                  placeholder="비밀번호"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full bg-white/[0.06] border border-white/15 rounded-2xl py-3.5 pl-11 pr-4 text-sm text-white focus:outline-none focus:border-indigo-400 transition-colors placeholder:text-slate-500"
                  required
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full bg-indigo-600 hover:bg-indigo-500 text-white py-3.5 rounded-2xl font-black text-base transition-all cursor-pointer active:scale-[0.98] disabled:opacity-50 mt-2 shadow-[0_0_25px_rgba(79,70,229,0.35)]"
              >
                {loading ? '인증 중...' : '선생님 로그인'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
