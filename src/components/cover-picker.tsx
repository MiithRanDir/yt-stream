"use client";

import { useEffect, useRef, useState } from "react";
import {
  ACCEPTED_LOGO_TYPES,
  composeCover,
  hasAnyLogo,
  paintCoverPreview,
  readLogoFile,
  withSlot,
  type ComposedCover,
  type CoverDraft,
  type CoverSlotKey,
} from "@/lib/cover-client";
import { Spinner } from "./ui";

const DEBOUNCE_MS = 250;
const ACCEPT = ACCEPTED_LOGO_TYPES.join(",");

const SLOTS: { key: CoverSlotKey; label: string; placeholder: string }[] = [
  { key: "teamA", label: "ทีม A (ซ้าย)", placeholder: "ชื่อทีม — ไม่เกิน 24 ตัวอักษร" },
  { key: "teamB", label: "ทีม B (ขวา)", placeholder: "ชื่อทีม — ไม่เกิน 24 ตัวอักษร" },
];

type Props = {
  title: string;
  draft: CoverDraft;
  /** Pass the useState setter directly — an inline arrow would re-trigger the effect forever. */
  onDraftChange: (next: CoverDraft) => void;
  /** Pass the useState setter directly (stable identity). */
  onCoverChange: (cover: ComposedCover | null) => void;
  onError: (message: string) => void;
};

/**
 * Two team logos + names → a live 1280x720 preview of the cover that will be
 * pushed to YouTube. Compositing happens here in the browser: device fonts render
 * Thai correctly and only the finished image crosses the network.
 */
export function CoverPicker({ title, draft, onDraftChange, onCoverChange, onError }: Props) {
  const previewRef = useRef<HTMLCanvasElement | null>(null);
  const [composing, setComposing] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  // State is written inside the timer/promise callbacks, never synchronously in
  // the effect body (react-hooks/set-state-in-effect).
  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setComposing(true);
      const wantsCover = hasAnyLogo(draft);
      const task = wantsCover
        ? composeCover(title, draft, previewRef.current).then((cover) => {
            if (!cancelled) onCoverChange(cover);
          })
        : paintCoverPreview(title, draft, previewRef.current).then(() => {
            if (!cancelled) onCoverChange(null);
          });
      task.then(
        () => {
          if (cancelled) return;
          setComposing(false);
          setFailure(null);
        },
        (err: unknown) => {
          if (cancelled) return;
          // A failed cover must never look like a ready one: the button stays
          // disabled and the reason is shown here, not as a vanishing toast.
          setComposing(false);
          setFailure(
            err instanceof Error ? err.message : "สร้างภาพหน้าปกไม่สำเร็จ — ลองใหม่อีกครั้ง",
          );
          onCoverChange(null);
        },
      );
    }, DEBOUNCE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [title, draft, onCoverChange]);

  /** Any edit invalidates the composed image right away, not 250 ms later. */
  function changeDraft(next: CoverDraft) {
    setFailure(null);
    onCoverChange(null);
    onDraftChange(next);
  }

  async function pickLogo(key: CoverSlotKey, file: File | null) {
    if (!file) return;
    try {
      const logo = await readLogoFile(file);
      changeDraft(withSlot(draft, key, { ...draft[key], logo }));
    } catch (err) {
      onError(err instanceof Error ? err.message : "อ่านไฟล์โลโก้ไม่สำเร็จ");
    }
  }

  const hasLogo = hasAnyLogo(draft);

  return (
    <div className="space-y-3">
      <canvas
        ref={previewRef}
        width={1280}
        height={720}
        aria-label="ตัวอย่างภาพหน้าปก 1280x720"
        className="block w-full rounded-2xl border border-line bg-app"
      />
      {failure ? (
        <p className="rounded-2xl border border-hot/40 bg-hot/10 px-3 py-2 text-xs leading-relaxed text-hot">
          {failure}
        </p>
      ) : (
        <p className="flex items-center gap-2 text-xs text-mut">
          {composing ? <Spinner /> : null}
          {composing
            ? "กำลังเตรียมภาพหน้าปก…"
            : hasLogo
              ? "พร้อมตั้งเป็นหน้าปก — พรีวิวขนาดจริง 1280×720"
              : "ไม่เลือกโลโก้เลย = จะไม่ตั้งหน้าปก"}
        </p>
      )}

      {SLOTS.map((slot) => {
        const current = draft[slot.key];
        return (
          <div key={slot.key} className="rounded-2xl border border-line bg-app p-3">
            <div className="mb-2 flex items-center justify-between">
              <p className="text-xs font-semibold text-mut">{slot.label}</p>
              {current.logo && (
                <button
                  type="button"
                  onClick={() => changeDraft(withSlot(draft, slot.key, { ...current, logo: null }))}
                  className="text-xs font-semibold text-hot"
                >
                  ลบ
                </button>
              )}
            </div>
            <label
              htmlFor={`cover-logo-${slot.key}`}
              className="block cursor-pointer rounded-xl border border-dashed border-line bg-panel px-3 py-3 text-center text-xs font-semibold"
            >
              {current.logo
                ? `เลือกใหม่ (${current.logo.width}×${current.logo.height})`
                : "เลือกไฟล์โลโก้ PNG / JPG / WebP"}
            </label>
            <input
              id={`cover-logo-${slot.key}`}
              type="file"
              accept={ACCEPT}
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0] ?? null;
                e.target.value = ""; // allow re-picking the same file
                void pickLogo(slot.key, file);
              }}
            />
            <input
              value={current.name}
              onChange={(e) =>
                changeDraft(withSlot(draft, slot.key, { ...current, name: e.target.value }))
              }
              maxLength={24}
              placeholder={slot.placeholder}
              className="mt-2 w-full rounded-xl border border-line bg-panel px-3 py-2.5 text-sm focus:border-hot focus:outline-none"
            />
          </div>
        );
      })}
    </div>
  );
}
