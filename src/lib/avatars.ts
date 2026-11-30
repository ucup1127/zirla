import type { AvatarPreset } from "@/types";

export const AVATAR_PRESETS: AvatarPreset[] = [
  {
    id: "pastel-sky",
    label: "Sky Mist",
    bgClass: "bg-sky-100",
    bgHex: "#E0F2FE",
    accentHex: "#38BDF8",
    initialsColor: "#0369A1",
    pattern: "waves",
  },
  {
    id: "pastel-indigo",
    label: "Soft Iris",
    bgClass: "bg-indigo-100",
    bgHex: "#E0E7FF",
    accentHex: "#818CF8",
    initialsColor: "#4338CA",
    pattern: "orbit",
  },
  {
    id: "pastel-mint",
    label: "Mint Dew",
    bgClass: "bg-emerald-100",
    bgHex: "#D1FAE5",
    accentHex: "#34D399",
    initialsColor: "#047857",
    pattern: "leaf",
  },
  {
    id: "pastel-peach",
    label: "Warm Apricot",
    bgClass: "bg-orange-100",
    bgHex: "#FFEDD5",
    accentHex: "#FB923C",
    initialsColor: "#C2410C",
    pattern: "halo",
  },
  {
    id: "pastel-rose",
    label: "Blush Petal",
    bgClass: "bg-rose-100",
    bgHex: "#FFE4E6",
    accentHex: "#FB7185",
    initialsColor: "#BE123C",
    pattern: "bloom",
  },
  {
    id: "pastel-lavender",
    label: "Lilac Cloud",
    bgClass: "bg-violet-100",
    bgHex: "#EDE9FE",
    accentHex: "#A78BFA",
    initialsColor: "#6D28D9",
    pattern: "dots",
  },
  {
    id: "pastel-amber",
    label: "Sunbeam",
    bgClass: "bg-amber-100",
    bgHex: "#FEF3C7",
    accentHex: "#FBBF24",
    initialsColor: "#B45309",
    pattern: "prism",
  },
  {
    id: "pastel-slate",
    label: "Frost Stone",
    bgClass: "bg-slate-200",
    bgHex: "#E2E8F0",
    accentHex: "#64748B",
    initialsColor: "#1E293B",
    pattern: "grid",
  },
];

export function getAvatarPreset(presetId?: string): AvatarPreset {
  return AVATAR_PRESETS.find((p) => p.id === presetId) ?? AVATAR_PRESETS[0];
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "ZL";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

async function renderScaledBlob(
  bitmap: ImageBitmap,
  targetW: number,
  targetH: number,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  mime: string,
  quality: number
): Promise<Blob> {
  if (typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(targetW, targetH);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("OffscreenCanvas 2D context unavailable");
    ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, targetW, targetH);
    try {
      return await canvas.convertToBlob({ type: mime, quality });
    } catch {
      return await canvas.convertToBlob({ type: "image/jpeg", quality });
    }
  }

  const canvas = document.createElement("canvas");
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context unavailable");
  ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, targetW, targetH);

  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Canvas toBlob returned null"));
      },
      mime,
      quality
    );
  });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Failed to read compressed blob"));
    reader.readAsDataURL(blob);
  });
}

async function loadImageBitmapWithFallback(file: File): Promise<{
  bitmap: ImageBitmap | HTMLImageElement;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === "function") {
    const bitmap = await createImageBitmap(file);
    return {
      bitmap,
      width: bitmap.width,
      height: bitmap.height,
      cleanup: () => bitmap.close(),
    };
  }

  const url = URL.createObjectURL(file);
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Failed to load image"));
    image.src = url;
  });
  return {
    bitmap: img,
    width: img.width,
    height: img.height,
    cleanup: () => URL.revokeObjectURL(url),
  };
}

/**
 * Asynchronously resizes & compresses a user avatar via createImageBitmap + OffscreenCanvas
 * (with HTML5 Canvas fallback) up to 256px WebP (< 35KB) for fast P2P sync.
 */
export async function compressAvatarImage(file: File): Promise<string> {
  const loaded = await loadImageBitmapWithFallback(file);
  try {
    const minDim = Math.min(loaded.width, loaded.height);
    const sx = (loaded.width - minDim) / 2;
    const sy = (loaded.height - minDim) / 2;

    if (loaded.bitmap instanceof ImageBitmap) {
      for (const dim of [256, 160, 112]) {
        const target = Math.min(dim, minDim);
        for (const quality of [0.75, 0.58, 0.42]) {
          const blob = await renderScaledBlob(
            loaded.bitmap,
            target,
            target,
            sx,
            sy,
            minDim,
            minDim,
            "image/webp",
            quality
          );
          if (blob.size <= 25000) {
            return await blobToDataUrl(blob);
          }
        }
      }
      const fallback = await renderScaledBlob(
        loaded.bitmap,
        96,
        96,
        sx,
        sy,
        minDim,
        minDim,
        "image/jpeg",
        0.5
      );
      return await blobToDataUrl(fallback);
    }

    // Standard canvas fallback when createImageBitmap is unavailable
    const canvas = document.createElement("canvas");
    canvas.width = 160;
    canvas.height = 160;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable");
    ctx.drawImage(loaded.bitmap, sx, sy, minDim, minDim, 0, 0, 160, 160);
    return canvas.toDataURL("image/webp", 0.75);
  } finally {
    loaded.cleanup();
  }
}

/**
 * Asynchronously compresses chat photos to max 1080px WebP (0.75 quality)
 * off the main UI thread before AES-GCM binary chunk encryption.
 */
export async function compressChatPhoto(file: File): Promise<File> {
  if (!file.type.startsWith("image/") || file.type === "image/gif") {
    return file;
  }

  const loaded = await loadImageBitmapWithFallback(file);
  try {
    const maxEdge = 1080;
    const scale = Math.min(1, maxEdge / Math.max(loaded.width, loaded.height));
    const targetW = Math.max(1, Math.round(loaded.width * scale));
    const targetH = Math.max(1, Math.round(loaded.height * scale));

    let blob: Blob;
    if (loaded.bitmap instanceof ImageBitmap) {
      blob = await renderScaledBlob(
        loaded.bitmap,
        targetW,
        targetH,
        0,
        0,
        loaded.width,
        loaded.height,
        "image/webp",
        0.75
      );
    } else {
      const canvas = document.createElement("canvas");
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext("2d");
      if (!ctx) return file;
      ctx.drawImage(loaded.bitmap, 0, 0, targetW, targetH);
      blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error("Canvas toBlob failed"))),
          "image/webp",
          0.75
        );
      });
    }

    // Only keep compressed result if smaller than original
    if (blob.size >= file.size && Math.max(loaded.width, loaded.height) <= maxEdge) {
      return file;
    }

    const baseName = file.name.replace(/\.[^.]+$/, "");
    const ext = blob.type === "image/webp" ? "webp" : "jpg";
    return new File([blob], `${baseName}.${ext}`, {
      type: blob.type || "image/webp",
      lastModified: Date.now(),
    });
  } catch {
    return file;
  } finally {
    loaded.cleanup();
  }
}
