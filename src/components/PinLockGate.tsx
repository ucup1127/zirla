"use client";

import React, { useCallback, useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Delete, ShieldCheck } from "lucide-react";
import { ZirlaMascot } from "@/components/ZirlaMascot";

interface PinLockGateProps {
  onVerifyPin: (pin: string) => Promise<"normal" | "panic" | "invalid">;
  onUnlockNormal: () => void;
  onUnlockPanic: () => Promise<void>;
}

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "clear", "0", "back"] as const;

export function PinLockGate({
  onVerifyPin,
  onUnlockNormal,
  onUnlockPanic,
}: PinLockGateProps) {
  const [pin, setPin] = useState("");
  const [errorShake, setErrorShake] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const submitPin = useCallback(
    async (candidate: string) => {
      if (checking) return;
      setChecking(true);
      try {
        const result = await onVerifyPin(candidate);
        if (result === "normal") {
          setPin("");
          onUnlockNormal();
        } else if (result === "panic") {
          setPin("");
          await onUnlockPanic();
        } else {
          setErrorShake(true);
          setErrorText("Incorrect PIN");
          setPin("");
          setTimeout(() => setErrorShake(false), 450);
        }
      } finally {
        setChecking(false);
      }
    },
    [checking, onUnlockNormal, onUnlockPanic, onVerifyPin]
  );

  const pushDigit = useCallback(
    (digit: string) => {
      if (checking || pin.length >= 4) return;
      setErrorText(null);
      const next = pin + digit;
      setPin(next);
      if (next.length === 4) {
        void submitPin(next);
      }
    },
    [checking, pin, submitPin]
  );

  const popDigit = useCallback(() => {
    if (checking) return;
    setErrorText(null);
    setPin((prev) => prev.slice(0, -1));
  }, [checking]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) {
        pushDigit(e.key);
      } else if (e.key === "Backspace") {
        popDigit();
      } else if (e.key === "Escape") {
        setPin("");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [popDigit, pushDigit]);

  return (
    <div className="flex min-h-screen flex-col justify-between bg-zirla-grid px-6 pt-12 pb-10">
      {/* Top Security Pill */}
      <div className="flex justify-center">
        <div className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/80 bg-white/90 px-3.5 py-1.5 text-[11px] font-semibold text-[#1E293B] shadow-xs">
          <ShieldCheck className="h-3.5 w-3.5 text-[#22C55E]" />
          <span>Zirla LAN Vault • Host-Only • AES-256</span>
        </div>
      </div>

      {/* Center Mascot (pure face with zero text beneath) & 4-Dot Indicators */}
      <div className="flex flex-col items-center text-center">
        <ZirlaMascot size={104} />

        <motion.div
          animate={errorShake ? { x: [-10, 10, -8, 8, -4, 4, 0] } : { x: 0 }}
          transition={{ duration: 0.4 }}
          className="mt-8 flex items-center gap-4"
        >
          {[0, 1, 2, 3].map((idx) => {
            const filled = idx < pin.length;
            return (
              <span
                key={idx}
                className={`h-3.5 w-3.5 rounded-full transition-all duration-150 ${
                  filled
                    ? "scale-110 bg-[#0052FF]"
                    : "border-2 border-slate-300 bg-white"
                }`}
              />
            );
          })}
        </motion.div>

        <div className="mt-3 h-5">
          {errorText && (
            <span className="text-[12px] font-semibold text-[#EF4444]">
              {errorText}
            </span>
          )}
        </div>
      </div>

      {/* Tactile Minimalist Keypad */}
      <div className="rounded-[32px] bg-white p-6 shadow-[0_-8px_30px_rgba(0,0,0,0.04)] border border-slate-100">
        <div className="grid grid-cols-3 gap-3">
          {KEYS.map((key) => {
            if (key === "clear") {
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setPin("");
                    setErrorText(null);
                  }}
                  className="flex h-14 items-center justify-center rounded-2xl bg-slate-50 text-[13px] font-semibold text-[#94A3B8] transition active:scale-95 hover:bg-slate-100"
                >
                  Clear
                </button>
              );
            }

            if (key === "back") {
              return (
                <button
                  key={key}
                  type="button"
                  onClick={popDigit}
                  aria-label="Backspace"
                  className="flex h-14 items-center justify-center rounded-2xl bg-slate-50 text-[#1E293B] transition active:scale-95 hover:bg-slate-100"
                >
                  <Delete className="h-5 w-5" />
                </button>
              );
            }

            return (
              <button
                key={key}
                type="button"
                onClick={() => pushDigit(key)}
                className="flex h-14 items-center justify-center rounded-2xl bg-[#F8F9FC] text-[20px] font-bold text-[#1E293B] border border-slate-100 transition active:scale-95 hover:bg-slate-100"
              >
                {key}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
