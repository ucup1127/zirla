"use client";

import React, { useCallback, useEffect, useState } from "react";
import { motion } from "framer-motion";

interface FeatureSpotlightTourProps {
  onComplete: () => void;
}

interface TourStep {
  targetId: string;
  title: string;
  text: string;
}

const TOUR_STEPS: TourStep[] = [
  {
    targetId: "tour-pair-offline",
    title: "1. Pair Offline via QR",
    text: "Tap here to show your QR code or scan a friend's QR on the same Wi-Fi/Hotspot to connect with zero internet.",
  },
  {
    targetId: "tour-profile-btn",
    title: "2. Profile, PIN Lock & Ghost Mode",
    text: "Customize your local name & avatar, view your E2EE key fingerprint, or set up an App Lock & Panic Wipe PIN.",
  },
  {
    targetId: "tour-new-group",
    title: "3. Create Local Group & Radio",
    text: "Start an encrypted local group chat or multi-user Push-to-Talk walkie-talkie channel over LAN.",
  },
  {
    targetId: "tour-security-pill",
    title: "4. Zero-Leak Network Shield",
    text: "Confirms all traffic is strictly locked to local LAN host routes—even if your Wi-Fi router has internet.",
  },
  {
    targetId: "tour-chat-area",
    title: "5. Swipe & Self-Destruct Controls",
    text: "Swipe left on any chat to toggle Ghost RAM-Only mode or permanently shred conversation history.",
  },
];

interface RectBox {
  top: number;
  left: number;
  width: number;
  height: number;
}

export function FeatureSpotlightTour({ onComplete }: FeatureSpotlightTourProps) {
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState<RectBox | null>(null);
  const [viewportSize, setViewportSize] = useState({ width: 430, height: 800 });

  const currentStep = TOUR_STEPS[stepIndex];
  const isLast = stepIndex === TOUR_STEPS.length - 1;

  const measureTarget = useCallback(() => {
    if (typeof window === "undefined") return;
    setViewportSize({ width: window.innerWidth, height: window.innerHeight });

    const el = document.querySelector<HTMLElement>(
      `[data-tour-id="${currentStep.targetId}"]`
    );
    if (!el) {
      setTargetRect(null);
      return;
    }

    const r = el.getBoundingClientRect();
    const pad = currentStep.targetId === "tour-chat-area" ? 2 : 6;
    setTargetRect({
      top: Math.max(8, r.top - pad),
      left: Math.max(8, r.left - pad),
      width: r.width + pad * 2,
      height: Math.min(r.height + pad * 2, window.innerHeight * 0.42),
    });
  }, [currentStep.targetId]);

  useEffect(() => {
    const el = document.querySelector<HTMLElement>(
      `[data-tour-id="${currentStep.targetId}"]`
    );
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
    const t = setTimeout(measureTarget, 80);
    window.addEventListener("resize", measureTarget);
    window.addEventListener("scroll", measureTarget, true);
    return () => {
      clearTimeout(t);
      window.removeEventListener("resize", measureTarget);
      window.removeEventListener("scroll", measureTarget, true);
    };
  }, [currentStep.targetId, measureTarget]);

  const handleNext = () => {
    if (isLast) {
      onComplete();
      return;
    }
    setStepIndex((i) => Math.min(TOUR_STEPS.length - 1, i + 1));
  };

  // Compute speech bubble placement inside the mobile shell
  const bubbleWidth = 270;
  const containerLeft = Math.max(0, (viewportSize.width - 430) / 2);
  const containerWidth = Math.min(430, viewportSize.width);
  const minLeft = containerLeft + 14;
  const maxLeft = containerLeft + containerWidth - bubbleWidth - 14;

  const targetCenterX = targetRect
    ? targetRect.left + targetRect.width / 2
    : containerLeft + containerWidth / 2;

  const bubbleLeft = Math.min(
    maxLeft,
    Math.max(minLeft, targetCenterX - bubbleWidth / 2)
  );

  const placeAbove = targetRect
    ? targetRect.top + targetRect.height > viewportSize.height * 0.56
    : false;

  const bubbleTop = targetRect
    ? placeAbove
      ? Math.max(16, targetRect.top - 178)
      : Math.min(
          viewportSize.height - 190,
          targetRect.top + targetRect.height + 14
        )
    : viewportSize.height * 0.35;

  const arrowLeft = Math.min(
    bubbleWidth - 28,
    Math.max(18, targetCenterX - bubbleLeft - 6)
  );

  return (
    <div
      className="fixed inset-0 z-50 mx-auto max-w-[430px]"
      role="dialog"
      aria-modal="true"
      aria-label="Zirla feature tour"
    >
      {/* Dimmed spotlight backdrop with rounded cutout around active target */}
      <svg
        className="fixed inset-0 h-full w-full pointer-events-auto"
        onClick={handleNext}
      >
        <defs>
          <mask id="zirla-spotlight-mask">
            <rect width="100%" height="100%" fill="white" />
            {targetRect && (
              <rect
                x={targetRect.left}
                y={targetRect.top}
                width={targetRect.width}
                height={targetRect.height}
                rx={16}
                ry={16}
                fill="black"
              />
            )}
          </mask>
        </defs>
        <rect
          width="100%"
          height="100%"
          fill="rgba(15, 23, 42, 0.45)"
          mask="url(#zirla-spotlight-mask)"
        />
      </svg>

      {/* Crisp spotlight ring around the target element */}
      {targetRect && (
        <motion.div
          key={`ring-${stepIndex}`}
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.2 }}
          style={{
            position: "fixed",
            top: targetRect.top,
            left: targetRect.left,
            width: targetRect.width,
            height: targetRect.height,
          }}
          className="pointer-events-none z-10 rounded-2xl ring-2 ring-[#0052FF] ring-offset-2 ring-offset-white/70 will-change-transform"
        />
      )}

      {/* Floating Coach-Mark Speech Bubble */}
      <motion.div
        key={`bubble-${stepIndex}`}
        initial={{ opacity: 0, y: placeAbove ? 8 : -8, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.22, ease: "easeOut" }}
        style={{
          position: "fixed",
          top: bubbleTop,
          left: bubbleLeft,
          width: bubbleWidth,
        }}
        className="z-20 max-w-[270px] rounded-2xl border border-slate-100 bg-white p-4 text-slate-800 shadow-xl will-change-transform"
      >
        {/* Directional Pointer Arrow */}
        {targetRect && (
          <span
            aria-hidden="true"
            style={{ left: arrowLeft }}
            className={`absolute h-3 w-3 rotate-45 border-slate-100 bg-white ${
              placeAbove
                ? "-bottom-1.5 border-r border-b"
                : "-top-1.5 border-l border-t"
            }`}
          />
        )}

        <div className="flex items-center justify-between gap-2">
          <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-bold text-[#0052FF]">
            {stepIndex + 1}/{TOUR_STEPS.length}
          </span>
        </div>

        <h3 className="mt-2 text-[14px] font-bold text-[#1E293B]">
          {currentStep.title}
        </h3>
        <p className="mt-1 text-[12px] leading-relaxed text-slate-500">
          {currentStep.text}
        </p>

        <div className="mt-3.5 flex items-center justify-between">
          <button
            type="button"
            onClick={onComplete}
            className="text-[12px] font-medium text-slate-400 transition hover:text-slate-700"
          >
            Skip Tour
          </button>

          <button
            type="button"
            onClick={handleNext}
            className="rounded-xl bg-[#1E293B] px-3.5 py-1.5 text-[12px] font-semibold text-white shadow-xs transition hover:bg-slate-800 active:scale-95"
          >
            {isLast ? "Got it!" : "Next"}
          </button>
        </div>
      </motion.div>
    </div>
  );
}
