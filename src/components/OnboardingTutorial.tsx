"use client";

import React, { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowRight,
  Check,
  CloudOff,
  Ghost,
  Lock,
  Mic,
  QrCode,
  Radio,
  ShieldCheck,
  Smartphone,
  Wifi,
} from "lucide-react";

interface OnboardingTutorialProps {
  onComplete: () => void;
}

interface SlideSpec {
  id: number;
  title: string;
  description: string;
}

const SLIDES: SlideSpec[] = [
  {
    id: 0,
    title: "100% Zero-Internet Local Network",
    description:
      "Connect both phones to the same Wi-Fi router or a Personal Hotspot—no mobile data, no SIM signal, and zero central servers needed.",
  },
  {
    id: 1,
    title: "Scan QR to Pair Securely",
    description:
      "Tap 'Pair Offline' and scan your friend's QR code to establish a direct peer-to-peer connection protected by double AES-256 encryption.",
  },
  {
    id: 2,
    title: "Crystal-Clear Calls & Walkie-Talkie",
    description:
      "Make zero-data voice calls or hold the mic button for instant Push-to-Talk walkie-talkie audio across the local network.",
  },
  {
    id: 3,
    title: "Leave Zero Digital Footprint",
    description:
      "Enable Ghost RAM-Only mode so messages never touch your phone's storage, or set a Panic PIN for instant emergency wipe.",
  },
];

function SlideVisual({ step }: { step: number }) {
  if (step === 0) {
    return (
      <div className="relative flex h-48 w-full items-center justify-center">
        <div className="flex items-center gap-5">
          <motion.div
            animate={{ y: [0, -4, 0] }}
            transition={{ duration: 2.6, repeat: Infinity, ease: "easeInOut" }}
            className="flex h-16 w-14 items-center justify-center rounded-2xl border border-slate-200 bg-white text-[#1E293B] shadow-sm will-change-transform"
          >
            <Smartphone className="h-7 w-7" />
          </motion.div>

          <div className="relative flex flex-col items-center">
            <motion.div
              animate={{ scale: [0.92, 1.08, 0.92], opacity: [0.7, 1, 0.7] }}
              transition={{ duration: 2, repeat: Infinity, ease: "easeInOut" }}
              className="flex h-11 w-11 items-center justify-center rounded-full bg-blue-50 text-[#0052FF] will-change-transform"
            >
              <Wifi className="h-5 w-5" />
            </motion.div>
            <div className="mt-2 inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-[10px] font-semibold text-slate-500">
              <CloudOff className="h-3 w-3 text-[#EF4444]" />
              <span>No Internet</span>
            </div>
          </div>

          <motion.div
            animate={{ y: [0, 4, 0] }}
            transition={{ duration: 2.6, repeat: Infinity, ease: "easeInOut" }}
            className="flex h-16 w-14 items-center justify-center rounded-2xl border border-slate-200 bg-white text-[#1E293B] shadow-sm will-change-transform"
          >
            <Smartphone className="h-7 w-7" />
          </motion.div>
        </div>
      </div>
    );
  }

  if (step === 1) {
    return (
      <div className="relative flex h-48 w-full items-center justify-center">
        <div className="relative flex h-32 w-32 items-center justify-center rounded-3xl border-2 border-[#0052FF]/25 bg-white shadow-sm">
          <QrCode className="h-20 w-20 text-[#1E293B]" strokeWidth={1.6} />

          {/* GPU-accelerated sweeping scan line */}
          <motion.div
            animate={{ y: [-44, 44, -44] }}
            transition={{ duration: 2.4, repeat: Infinity, ease: "easeInOut" }}
            className="absolute inset-x-3 h-0.5 rounded-full bg-[#0052FF] shadow-[0_0_8px_rgba(0,82,255,0.6)] will-change-transform"
          />

          <motion.div
            initial={{ scale: 0.85 }}
            animate={{ scale: [0.95, 1.06, 0.95] }}
            transition={{ duration: 2, repeat: Infinity, ease: "easeInOut" }}
            className="absolute -right-3 -bottom-3 flex h-10 w-10 items-center justify-center rounded-2xl bg-[#22C55E] text-white ring-4 ring-white shadow-md will-change-transform"
          >
            <ShieldCheck className="h-5 w-5" />
          </motion.div>
        </div>
      </div>
    );
  }

  if (step === 2) {
    return (
      <div className="relative flex h-48 w-full items-center justify-center">
        <motion.span
          animate={{ scale: [1, 1.65], opacity: [0.45, 0] }}
          transition={{ duration: 1.9, repeat: Infinity, ease: "easeOut" }}
          className="absolute h-20 w-20 rounded-full bg-[#0052FF]/25 will-change-transform"
        />
        <motion.span
          animate={{ scale: [1, 2.05], opacity: [0.3, 0] }}
          transition={{
            duration: 1.9,
            repeat: Infinity,
            ease: "easeOut",
            delay: 0.6,
          }}
          className="absolute h-20 w-20 rounded-full bg-[#22C55E]/25 will-change-transform"
        />

        <div className="relative z-10 flex h-20 w-20 items-center justify-center rounded-3xl bg-[#1E293B] text-white shadow-md">
          <Mic className="h-9 w-9 text-[#22C55E]" />
        </div>

        <div className="absolute bottom-4 inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-[11px] font-semibold text-emerald-700 border border-emerald-100">
          <Radio className="h-3.5 w-3.5 animate-pulse" />
          <span>Live Opus PTT Audio</span>
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex h-48 w-full items-center justify-center">
      <motion.div
        animate={{ y: [0, -6, 0] }}
        transition={{ duration: 2.4, repeat: Infinity, ease: "easeInOut" }}
        className="relative flex h-24 w-24 items-center justify-center rounded-[28px] border border-indigo-100 bg-indigo-50/70 text-[#6366F1] shadow-xs will-change-transform"
      >
        <Ghost className="h-11 w-11" />
        <span className="absolute -right-2 -bottom-2 flex h-9 w-9 items-center justify-center rounded-xl bg-[#1E293B] text-white ring-3 ring-white shadow-sm">
          <Lock className="h-4 w-4" />
        </span>
      </motion.div>

      <div className="absolute bottom-4 inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1 text-[11px] font-semibold text-[#1E293B]">
        <span>RAM-Only • Auto-Wipe • Panic PIN</span>
      </div>
    </div>
  );
}

export function OnboardingTutorial({ onComplete }: OnboardingTutorialProps) {
  const [step, setStep] = useState(0);
  const [direction, setDirection] = useState(1);
  const current = SLIDES[step];
  const isLast = step === SLIDES.length - 1;

  const handleNext = () => {
    if (isLast) {
      onComplete();
      return;
    }
    setDirection(1);
    setStep((s) => Math.min(SLIDES.length - 1, s + 1));
  };

  const goToStep = (target: number) => {
    setDirection(target >= step ? 1 : -1);
    setStep(target);
  };

  return (
    <div className="mx-auto flex min-h-[100dvh] w-full max-w-lg flex-col justify-between bg-zirla-grid px-4 pt-6 pb-6 overflow-hidden sm:px-5 sm:pt-10 sm:pb-8 safe-pt safe-pb">
      {/* Top Bar Controls */}
      <div className="flex items-center justify-between">
        <span className="rounded-full border border-slate-200/80 bg-white/90 px-3 py-1 text-[12px] font-semibold text-[#1E293B] shadow-2xs">
          Step {step + 1} of {SLIDES.length}
        </span>

        <button
          type="button"
          onClick={onComplete}
          className="rounded-full px-3 py-1 text-sm font-medium text-slate-400 transition hover:text-slate-700"
        >
          Skip
        </button>
      </div>

      {/* Interactive Card Slide Viewport */}
      <div className="my-6 flex flex-1 flex-col justify-center">
        <div className="overflow-hidden rounded-[32px] border border-slate-100 bg-white p-6 shadow-[0_12px_36px_rgba(15,23,42,0.05)]">
          <AnimatePresence mode="wait" custom={direction}>
            <motion.div
              key={current.id}
              custom={direction}
              initial={{ x: direction > 0 ? 48 : -48, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: direction > 0 ? -48 : 48, opacity: 0 }}
              transition={{ duration: 0.26, ease: "easeOut" }}
              className="will-change-transform"
            >
              <div className="rounded-3xl bg-[#F8F9FC] border border-slate-100/80">
                <SlideVisual step={step} />
              </div>

              <div className="mt-6 text-center">
                <h2 className="text-[22px] font-bold leading-snug tracking-tight text-[#1E293B]">
                  {current.title}
                </h2>
                <p className="mt-2.5 text-[14px] leading-relaxed text-[#64748B]">
                  {current.description}
                </p>
              </div>
            </motion.div>
          </AnimatePresence>
        </div>
      </div>

      {/* Bottom Pagination Dots & Next / Start Using Zirla CTA */}
      <div className="space-y-5">
        <div className="flex items-center justify-center gap-2">
          {SLIDES.map((s) => {
            const active = s.id === step;
            return (
              <button
                key={s.id}
                type="button"
                aria-label={`Go to step ${s.id + 1}`}
                onClick={() => goToStep(s.id)}
                className={`h-2 rounded-full transition-all duration-200 ${
                  active ? "w-6 bg-[#0052FF]" : "w-2 bg-slate-300"
                }`}
              />
            );
          })}
        </div>

        <button
          type="button"
          onClick={handleNext}
          className="flex h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-slate-900 text-[15px] font-semibold text-white shadow-lg transition hover:bg-slate-800 active:scale-[0.98]"
        >
          <span>{isLast ? "Start Using Zirla" : "Next"}</span>
          {isLast ? (
            <Check className="h-4 w-4 text-[#22C55E]" />
          ) : (
            <ArrowRight className="h-4 w-4" />
          )}
        </button>
      </div>
    </div>
  );
}
