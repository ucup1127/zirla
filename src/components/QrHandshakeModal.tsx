"use client";

import React, { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { QRCodeSVG } from "qrcode.react";
import {
  Camera,
  Check,
  Copy,
  Loader2,
  QrCode,
  Radio,
  ScanLine,
  Wifi,
  X,
} from "lucide-react";
import { LocalWebSocketSignaler } from "@/lib/signaling";
import { decodeSignalPayload, type LocalP2PManager } from "@/lib/webrtc";
import type { IdentityKeyRecord, UserProfile } from "@/types";

interface QrHandshakeModalProps {
  p2p: LocalP2PManager;
  profile: UserProfile;
  identity: IdentityKeyRecord;
  connectedPeerIds: string[];
  onClose: () => void;
  onConnectedPeer: (peerId: string) => void;
}

type ModalTab = "show-qr" | "scan-qr" | "local-ws";

export function QrHandshakeModal({
  p2p,
  profile,
  identity,
  connectedPeerIds,
  onClose,
  onConnectedPeer,
}: QrHandshakeModalProps) {
  const [tab, setTab] = useState<ModalTab>("show-qr");
  const [offerCode, setOfferCode] = useState<string>("");
  const [sessionId, setSessionId] = useState<string>("");
  const [answerCode, setAnswerCode] = useState<string>("");
  const [awaitingPeerId, setAwaitingPeerId] = useState<string | null>(null);
  const [manualInput, setManualInput] = useState<string>("");
  const [isScanningAnswerForOffer, setIsScanningAnswerForOffer] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string>("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [generating, setGenerating] = useState(false);

  // Optional Local WebSocket Signaling state
  const [wsUrl, setWsUrl] = useState("ws://localhost:8787");
  const [wsRoom, setWsRoom] = useState("4290");
  const [wsStatus, setWsStatus] = useState<"idle" | "connecting" | "waiting" | "paired">("idle");
  const signalerRef = useRef<LocalWebSocketSignaler | null>(null);

  const scannerRef = useRef<{ stop: () => Promise<void>; clear: () => void } | null>(null);
  const scannerContainerId = "zirla-qr-reader";

  const stopScanner = async () => {
    if (scannerRef.current) {
      try {
        await scannerRef.current.stop();
        scannerRef.current.clear();
      } catch {
        // Ignore stop errors if already stopped
      }
      scannerRef.current = null;
    }
    setCameraActive(false);
  };

  // Generate fresh local Offer when opening "Show My QR"
  useEffect(() => {
    let cancelled = false;
    const initOffer = async () => {
      if (tab !== "show-qr" || offerCode) return;
      setGenerating(true);
      setErrorMessage(null);
      try {
        const res = await p2p.createOffer(profile, identity);
        if (!cancelled) {
          setSessionId(res.sessionId);
          setOfferCode(res.encodedOffer);
          setStatusMessage("Host-only ECDH Offer ready for friend to scan");
        }
      } catch (err) {
        if (!cancelled) {
          setErrorMessage(
            err instanceof Error ? err.message : "Could not initialize WebRTC offer"
          );
        }
      } finally {
        if (!cancelled) setGenerating(false);
      }
    };
    initOffer();
    return () => {
      cancelled = true;
    };
  }, [tab, offerCode, p2p, profile, identity]);

  useEffect(() => {
    if (awaitingPeerId && connectedPeerIds.includes(awaitingPeerId)) {
      void stopScanner();
      signalerRef.current?.disconnect();
      onConnectedPeer(awaitingPeerId);
    }
  }, [awaitingPeerId, connectedPeerIds, onConnectedPeer]);

  useEffect(() => {
    return () => {
      void stopScanner();
      signalerRef.current?.disconnect();
    };
  }, []);

  const handlePayloadScannedOrPasted = async (raw: string) => {
    const cleaned = raw.trim();
    if (!cleaned) return;
    setErrorMessage(null);

    const decoded = decodeSignalPayload(cleaned);
    if (!decoded) {
      setErrorMessage("Unrecognized Zirla QR or code. Make sure it starts with ZL2:.");
      return;
    }

    try {
      if (decoded.t === "offer") {
        await stopScanner();
        setGenerating(true);
        const res = await p2p.acceptOfferAndCreateAnswer(cleaned, profile, identity);
        setAwaitingPeerId(res.peerId);
        setAnswerCode(res.encodedAnswer);
        setStatusMessage(`Verified ECDH key for ${res.remoteMeta.n}. Show Answer QR!`);
        setManualInput("");
      } else if (decoded.t === "answer") {
        if (!sessionId) {
          setErrorMessage("Please generate your Offer QR first on the 'Show My QR' tab.");
          return;
        }
        await stopScanner();
        const res = await p2p.completeOfferWithAnswer(sessionId, cleaned);
        setAwaitingPeerId(res.peerId);
        setIsScanningAnswerForOffer(false);
        setStatusMessage(`Linking directly to ${res.remoteMeta.n}...`);
        setManualInput("");
        onConnectedPeer(res.peerId);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to process signal payload");
    } finally {
      setGenerating(false);
    }
  };

  const startCameraScanner = async () => {
    setErrorMessage(null);
    await stopScanner();
    try {
      const { Html5Qrcode } = await import("html5-qrcode");
      setCameraActive(true);

      // Wait one tick for container mount
      await new Promise((r) => setTimeout(r, 60));
      const qr = new Html5Qrcode(scannerContainerId);
      scannerRef.current = qr;

      await qr.start(
        { facingMode: "environment" },
        { fps: 10, qrbox: { width: 210, height: 210 } },
        (decodedText) => {
          void handlePayloadScannedOrPasted(decodedText);
        },
        () => {
          // Ignore per-frame scan misses
        }
      );
    } catch {
      setCameraActive(false);
      setErrorMessage(
        "Camera access unavailable or denied. You can paste your friend's code below instead."
      );
    }
  };

  const copyCode = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleStartWsPairing = (role: "host" | "join") => {
    setErrorMessage(null);
    setWsStatus("connecting");
    const signaler = new LocalWebSocketSignaler();
    signalerRef.current = signaler;

    signaler.connect(
      wsUrl.trim(),
      wsRoom.trim() || "4290",
      { fingerprint: profile.fingerprint, name: profile.name },
      {
        onConnected: async () => {
          setWsStatus("waiting");
          if (role === "host") {
            const res = await p2p.createOffer(profile, identity);
            setSessionId(res.sessionId);
            signaler.sendSignal("offer", res.encodedOffer, {
              fingerprint: profile.fingerprint,
              name: profile.name,
            });
            setStatusMessage("Waiting for friend in room...");
          } else {
            setStatusMessage("Joined room. Waiting for host offer...");
          }
        },
        onPeerJoined: async () => {
          if (role === "host") {
            const res = await p2p.createOffer(profile, identity);
            setSessionId(res.sessionId);
            signaler.sendSignal("offer", res.encodedOffer, {
              fingerprint: profile.fingerprint,
              name: profile.name,
            });
          }
        },
        onOffer: async (payload) => {
          const res = await p2p.acceptOfferAndCreateAnswer(payload, profile, identity);
          signaler.sendSignal("answer", res.encodedAnswer, {
            fingerprint: profile.fingerprint,
            name: profile.name,
          });
          setWsStatus("paired");
          onConnectedPeer(res.peerId);
        },
        onAnswer: async (payload) => {
          if (!sessionId) return;
          const res = await p2p.completeOfferWithAnswer(sessionId, payload);
          setWsStatus("paired");
          onConnectedPeer(res.peerId);
        },
        onError: (err) => {
          setErrorMessage(err);
          setWsStatus("idle");
        },
        onClose: () => {
          setWsStatus((prev) => (prev === "paired" ? "paired" : "idle"));
        },
      }
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 backdrop-blur-[2px] md:items-center md:p-6">
      <motion.div
        initial={{ y: 48, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 48, opacity: 0 }}
        transition={{ type: "spring", stiffness: 360, damping: 34 }}
        className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-[28px] bg-white px-4 pt-5 pb-8 shadow-2xl will-change-transform sm:rounded-t-[32px] sm:px-5 md:rounded-[32px] safe-pb"
      >
        {/* Header */}
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-[18px] font-bold text-[#1E293B]">
              Zirla Offline Handshake
            </h2>
            <p className="text-[12px] text-[#94A3B8]">
              Zero-server WebRTC over local Wi-Fi / Hotspot
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              void stopScanner();
              signalerRef.current?.disconnect();
              onClose();
            }}
            aria-label="Close pairing modal"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-[#1E293B]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Instruction Banner */}
        <div className="mt-4 flex items-start gap-2.5 rounded-2xl border border-indigo-100 bg-indigo-50/60 p-3 text-[12px] text-[#1E293B]">
          <Wifi className="mt-0.5 h-4 w-4 shrink-0 text-[#6366F1]" />
          <span>
            Connect both phones to the same Wi-Fi or Personal Hotspot — no
            internet data needed.
          </span>
        </div>

        {/* Mode Tabs */}
        <div className="mt-4 grid grid-cols-3 gap-1.5 rounded-2xl bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => {
              void stopScanner();
              setIsScanningAnswerForOffer(false);
              setTab("show-qr");
            }}
            className={`flex items-center justify-center gap-1 rounded-xl py-2 text-[12px] font-semibold transition ${
              tab === "show-qr"
                ? "bg-white text-[#1E293B] shadow-xs"
                : "text-slate-500"
            }`}
          >
            <QrCode className="h-3.5 w-3.5" />
            <span>Show My QR</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setIsScanningAnswerForOffer(false);
              setTab("scan-qr");
            }}
            className={`flex items-center justify-center gap-1 rounded-xl py-2 text-[12px] font-semibold transition ${
              tab === "scan-qr"
                ? "bg-white text-[#1E293B] shadow-xs"
                : "text-slate-500"
            }`}
          >
            <ScanLine className="h-3.5 w-3.5" />
            <span>Scan Friend&apos;s</span>
          </button>

          <button
            type="button"
            onClick={() => {
              void stopScanner();
              setTab("local-ws");
            }}
            className={`flex items-center justify-center gap-1 rounded-xl py-2 text-[12px] font-semibold transition ${
              tab === "local-ws"
                ? "bg-white text-[#1E293B] shadow-xs"
                : "text-slate-500"
            }`}
          >
            <Radio className="h-3.5 w-3.5" />
            <span>Local Node</span>
          </button>
        </div>

        {errorMessage && (
          <div className="mt-3 rounded-2xl bg-red-50 px-3.5 py-2.5 text-[12px] font-medium text-[#EF4444]">
            {errorMessage}
          </div>
        )}

        {statusMessage && !errorMessage && (
          <div className="mt-3 rounded-2xl bg-emerald-50 px-3.5 py-2 text-[12px] font-semibold text-emerald-700">
            {statusMessage}
          </div>
        )}

        {/* TAB 1: SHOW MY QR (OFFER + RECEIVE ANSWER) */}
        {tab === "show-qr" && (
          <div className="mt-4 space-y-4">
            {!isScanningAnswerForOffer ? (
              <div className="flex flex-col items-center rounded-3xl border border-slate-100 bg-[#F8F9FC] p-5">
                <span className="mb-3 rounded-full bg-white px-3 py-1 text-[11px] font-semibold text-[#1E293B] border border-slate-100">
                  Step 1: Friend scans this Offer QR
                </span>

                {generating || !offerCode ? (
                  <div className="flex h-52 w-52 items-center justify-center rounded-2xl bg-white">
                    <Loader2 className="h-7 w-7 animate-spin text-[#6366F1]" />
                  </div>
                ) : (
                  <div className="rounded-2xl bg-white p-3.5 shadow-xs border border-slate-100">
                    <QRCodeSVG value={offerCode} size={208} level="L" />
                  </div>
                )}

                {offerCode && (
                  <div className="mt-3 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => copyCode(offerCode)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3 py-1.5 text-[12px] font-semibold text-[#1E293B] border border-slate-200/80"
                    >
                      {copied ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-[#22C55E]" />
                          <span>Copied Code</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          <span>Copy Offer Code</span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>
            ) : null}

            {/* Step 2 on Initiator: Scan or Paste Friend's Answer */}
            <div className="rounded-2xl border border-slate-100 bg-white p-4">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-bold text-[#1E293B]">
                  Step 2: Apply Friend&apos;s Answer
                </span>
                <button
                  type="button"
                  onClick={() => {
                    if (cameraActive) {
                      void stopScanner();
                      setIsScanningAnswerForOffer(false);
                    } else {
                      setIsScanningAnswerForOffer(true);
                      void startCameraScanner();
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-xl bg-[#1E293B] px-3 py-1.5 text-[11px] font-semibold text-white"
                >
                  <Camera className="h-3.5 w-3.5" />
                  <span>{cameraActive ? "Stop Camera" : "Scan Answer QR"}</span>
                </button>
              </div>

              {cameraActive && isScanningAnswerForOffer && (
                <div className="mt-3 overflow-hidden rounded-2xl bg-slate-900">
                  <div id={scannerContainerId} className="w-full" />
                </div>
              )}

              <div className="mt-3 flex gap-2">
                <input
                  type="text"
                  value={manualInput}
                  onChange={(e) => setManualInput(e.target.value)}
                  placeholder="Or paste Answer code (ZL2:...)"
                  className="h-10 min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 text-[12px] text-[#1E293B] outline-none focus:border-indigo-300"
                />
                <button
                  type="button"
                  onClick={() => handlePayloadScannedOrPasted(manualInput)}
                  className="rounded-xl bg-[#6366F1] px-3.5 text-[12px] font-semibold text-white"
                >
                  Connect
                </button>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: SCAN FRIEND'S QR (ACCEPT OFFER & SHOW ANSWER QR) */}
        {tab === "scan-qr" && (
          <div className="mt-4 space-y-4">
            {answerCode ? (
              <div className="flex flex-col items-center rounded-3xl border border-slate-100 bg-[#F8F9FC] p-5">
                <span className="mb-3 rounded-full bg-emerald-100 px-3 py-1 text-[11px] font-semibold text-emerald-700">
                  Step 2: Show this Answer QR to your friend
                </span>
                <div className="rounded-2xl bg-white p-3.5 shadow-xs border border-slate-100">
                  <QRCodeSVG value={answerCode} size={208} level="L" />
                </div>
                <div className="mt-3 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => copyCode(answerCode)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3 py-1.5 text-[12px] font-semibold text-[#1E293B] border border-slate-200/80"
                  >
                    {copied ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-[#22C55E]" />
                        <span>Copied Answer</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>Copy Answer Code</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setAnswerCode("")}
                    className="rounded-xl bg-slate-200/70 px-3 py-1.5 text-[12px] font-semibold text-slate-700"
                  >
                    Scan Again
                  </button>
                </div>
              </div>
            ) : (
              <div className="rounded-3xl border border-slate-100 bg-[#F8F9FC] p-4">
                {cameraActive ? (
                  <div className="space-y-3">
                    <div className="overflow-hidden rounded-2xl bg-slate-900">
                      <div id={scannerContainerId} className="w-full" />
                    </div>
                    <button
                      type="button"
                      onClick={() => void stopScanner()}
                      className="w-full rounded-xl bg-slate-200 py-2 text-[12px] font-semibold text-[#1E293B]"
                    >
                      Stop Camera
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-col items-center py-6 text-center">
                    <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-white text-[#6366F1] shadow-xs">
                      <Camera className="h-6 w-6" />
                    </div>
                    <p className="mt-3 text-[14px] font-bold text-[#1E293B]">
                      Scan Friend&apos;s Offer QR
                    </p>
                    <p className="mt-1 max-w-[240px] text-[12px] text-[#94A3B8]">
                      Point your camera at the QR code on your friend&apos;s screen.
                    </p>
                    <button
                      type="button"
                      onClick={() => void startCameraScanner()}
                      className="mt-4 inline-flex items-center gap-2 rounded-2xl bg-[#1E293B] px-5 py-2.5 text-[13px] font-semibold text-white shadow-sm"
                    >
                      <Camera className="h-4 w-4" />
                      <span>Open Camera Scanner</span>
                    </button>
                  </div>
                )}

                <div className="mt-4 border-t border-slate-200/70 pt-3">
                  <p className="mb-1.5 text-[11px] font-semibold text-slate-500">
                    Or paste Offer code manually:
                  </p>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={manualInput}
                      onChange={(e) => setManualInput(e.target.value)}
                      placeholder="Paste ZL2:... code"
                      className="h-10 min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3 text-[12px] text-[#1E293B] outline-none focus:border-indigo-300"
                    />
                    <button
                      type="button"
                      onClick={() => handlePayloadScannedOrPasted(manualInput)}
                      className="rounded-xl bg-[#6366F1] px-3.5 text-[12px] font-semibold text-white"
                    >
                      Accept
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 3: OPTIONAL LOCAL WEBSOCKET SIGNALING NODE */}
        {tab === "local-ws" && (
          <div className="mt-4 space-y-3 rounded-3xl border border-slate-100 bg-[#F8F9FC] p-4">
            <p className="text-[12px] text-slate-600">
              Optional fallback when a local router/laptop runs{" "}
              <code className="rounded bg-white px-1.5 py-0.5 text-[11px] font-semibold">
                npm run signaling
              </code>
              . Still 100% internet-free.
            </p>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-500">
                Local Signaling WebSocket URL
              </label>
              <input
                type="text"
                value={wsUrl}
                onChange={(e) => setWsUrl(e.target.value)}
                placeholder="ws://192.168.1.10:8787"
                className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-[13px] text-[#1E293B] outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-500">
                Shared 4-Digit Room PIN
              </label>
              <input
                type="text"
                maxLength={12}
                value={wsRoom}
                onChange={(e) => setWsRoom(e.target.value)}
                placeholder="4290"
                className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 font-mono text-[14px] font-bold text-[#1E293B] outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                disabled={wsStatus === "connecting"}
                onClick={() => handleStartWsPairing("host")}
                className="h-11 rounded-2xl bg-[#1E293B] text-[13px] font-semibold text-white disabled:opacity-50"
              >
                Host Room
              </button>
              <button
                type="button"
                disabled={wsStatus === "connecting"}
                onClick={() => handleStartWsPairing("join")}
                className="h-11 rounded-2xl bg-[#6366F1] text-[13px] font-semibold text-white disabled:opacity-50"
              >
                Join Room
              </button>
            </div>
          </div>
        )}
      </motion.div>
    </div>
  );
}
