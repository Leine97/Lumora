import { tr } from "./i18n";
import { useEffect, useRef, useState } from "react";
import { LockKeyhole, LockKeyholeOpen } from "lucide-react";

// Only an uninterrupted hold on a visible button can unlock. Keep the
// shield in place until the finger lifts so the release can't hit a control.
export function TouchLock({ unlock }: { unlock: () => void }) {
  const [visible, show] = useState(true),
    [holding, hold] = useState(false),
    [ready, arm] = useState(false);
  const hideTimer = useRef(0),
    holdTimer = useRef(0);
  const gesture = useRef<{
    id: number;
    x: number;
    y: number;
    started: number;
  } | null>(null);
  function reveal() {
    show(true);
    clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => show(false), 3200);
  }
  function cancel() {
    clearTimeout(holdTimer.current);
    gesture.current = null;
    hold(false);
    arm(false);
    reveal();
  }
  useEffect(() => {
    reveal();
    function key(e: KeyboardEvent) {
      e.preventDefault();
      e.stopImmediatePropagation();
      reveal();
    }
    window.addEventListener("keydown", key, true);
    document.addEventListener("visibilitychange", cancel);
    return () => {
      window.removeEventListener("keydown", key, true);
      document.removeEventListener("visibilitychange", cancel);
      clearTimeout(hideTimer.current);
      clearTimeout(holdTimer.current);
    };
  }, []);
  return (
    <div
      className="touchLock"
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={(e) => {
        if (!e.isPrimary) cancel();
        else reveal();
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <button
        aria-label={tr("Hold to unlock")}
        className={visible ? "visible" : ""}
        data-holding={holding}
        onPointerDown={(e) => {
          if (!visible || !e.isPrimary || e.button !== 0) return;
          e.preventDefault();
          e.stopPropagation();
          clearTimeout(hideTimer.current);
          e.currentTarget.setPointerCapture(e.pointerId);
          gesture.current = {
            id: e.pointerId,
            x: e.clientX,
            y: e.clientY,
            started: performance.now(),
          };
          hold(true);
          holdTimer.current = window.setTimeout(() => arm(true), 2000);
        }}
        onPointerMove={(e) => {
          const g = gesture.current;
          if (g && Math.hypot(e.clientX - g.x, e.clientY - g.y) > 22) cancel();
        }}
        onPointerUp={(e) => {
          const g = gesture.current;
          const complete =
            g && g.id === e.pointerId && performance.now() - g.started >= 2000;
          cancel();
          if (complete) unlock();
        }}
        onPointerCancel={cancel}
        onLostPointerCapture={() => {
          if (gesture.current) cancel();
        }}
      >
        {ready ? <LockKeyholeOpen /> : <LockKeyhole />}
        <span>{ready ? tr("Release to unlock") : tr("Hold 2s to unlock")}</span>
      </button>
    </div>
  );
}
