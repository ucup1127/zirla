"use client";

import React from "react";
import { motion } from "framer-motion";
import { ArrowRight, ShieldCheck } from "lucide-react";
import { ZirlaMascot } from "@/components/ZirlaMascot";

interface WelcomeSplashProps {
  onStart: () => void;
}

export function WelcomeSplash({ onStart }: WelcomeSplashProps) {
  return (
    <div className="flex min-h-[100dvh] w-full flex-col justify-between bg-zirla-grid px-4 pt-8 pb-6 overflow-hidden sm:px-6 sm:pt-12 sm:pb-10 md:items-center md:justify-center md:gap-10 safe-pt safe-pb">
      {/* Subtle Top Security Pill */}
      <motion.div
        initial={{ opacity: 0, y: -8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, ease: "easeOut" }}
        className="flex justify-center will-change-transform"
      >
        <div className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/80 bg-white/90 px-3.5 py-1.5 text-[11px] font-semibold text-[#1E293B] shadow-xs">
          <ShieldCheck className="h-3.5 w-3.5 text-[#22C55E]" />
          <span>Zirla LAN Vault • Host-Only • AES-256</span>
        </div>
      </motion.div>

      {/* Center Mascot with Pulsing Radio Waves + Brand Title */}
      <div className="flex flex-col items-center text-center">
        <div className="relative flex items-center justify-center">
          <motion.span
            initial={{ scale: 0.85, opacity: 0 }}
            animate={{ scale: [1, 1.65], opacity: [0.45, 0] }}
            transition={{
              duration: 2.2,
              repeat: Infinity,
              ease: "easeOut",
            }}
            className="absolute h-32 w-32 rounded-[36px] border-2 border-[#0052FF]/25 will-change-transform"
          />
          <motion.span
            initial={{ scale: 0.85, opacity: 0 }}
            animate={{ scale: [1, 1.95], opacity: [0.3, 0] }}
            transition={{
              duration: 2.2,
              repeat: Infinity,
              ease: "easeOut",
              delay: 0.7,
            }}
            className="absolute h-32 w-32 rounded-[36px] border-2 border-[#0052FF]/15 will-change-transform"
          />

          <motion.div
            initial={{ scale: 0.8, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{
              type: "spring",
              stiffness: 280,
              damping: 22,
            }}
            className="relative z-10 will-change-transform"
          >
            <ZirlaMascot size={120} className="shadow-md" />
          </motion.div>
        </div>

        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.22, ease: "easeOut" }}
          className="mt-8 will-change-transform"
        >
          <h1 className="text-[36px] font-extrabold tracking-tight text-[#1E293B]">
            Zirla
          </h1>
          <p className="mt-2 max-w-[270px] text-[15px] font-medium leading-relaxed text-[#64748B]">
            Zero-Internet Local Chat, Voice &amp; Walkie-Talkie
          </p>
        </motion.div>
      </div>

      {/* Bottom White Card Surface with Tactile Start Button */}
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, delay: 0.38, ease: "easeOut" }}
        className="w-full max-w-sm rounded-[28px] border border-slate-100 bg-white p-4 shadow-[0_-8px_30px_rgba(0,0,0,0.03)] sm:rounded-[32px] sm:p-5 md:shadow-[0_16px_44px_rgba(15,23,42,0.06)] will-change-transform"
      >
        <p className="mb-4 text-center text-[12px] font-medium text-[#94A3B8]">
          100% peer-to-peer over local Wi-Fi or Personal Hotspot
        </p>
        <button
          type="button"
          onClick={onStart}
          className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-slate-900 text-[15px] font-semibold text-white shadow-lg transition hover:bg-slate-800 active:scale-[0.98]"
        >
          <span>Start</span>
          <ArrowRight className="h-4 w-4" />
        </button>
      </motion.div>
    </div>
  );
}
