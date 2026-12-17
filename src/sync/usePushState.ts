// What this device can do about notifications, read once per app mount and shared by everything that
// renders it: the bell on every block, the switch in a block's editor or sheet, and the Settings row.
//
// One read, not one per block popup: the answer is a property of the device, not of a block. One
// holder, not one per screen: a tap that repairs this device (askAndSubscribe) or gives it up
// (dropDevice) must be seen by the bells on the grid behind it, not only by the control that did it.
import { useCallback, useEffect, useRef, useState } from "react";
import { pushState, type PushState } from "./pushDevice";

export type PushDevice = {
  /** null until it has been read, and after a read that failed: a state nothing may claim */
  push: PushState | null;
  /** what a tap learned (askAndSubscribe's answer) */
  setPush: (next: PushState | null) => void;
  /** ask this device again, after something here changed it (dropDevice) */
  reread: () => void;
};

const WARN = "could not read this device's notification state";
export function usePushState(): PushDevice {
  const [push, setPush] = useState<PushState | null>(null);
  // armed inside the effect, not at the first render: a remount (React's strict mode does one)
  // must read again, or the state never arrives and every control stays dead
  const alive = useRef(true);

  // pushState() answers for itself and does not throw; a rejection all the same must not go
  // unhandled, and leaves the state unknown rather than a guess
  const reread = useCallback(() => {
    void pushState()
      .then((s) => {
        if (alive.current) setPush(s);
      })
      .catch((e) => {
        console.warn(WARN, e);
        if (alive.current) setPush(null);
      });
  }, []);

  useEffect(() => {
    alive.current = true;
    reread();
    return () => {
      alive.current = false;
    };
  }, [reread]);

  const set = useCallback((next: PushState | null) => {
    if (alive.current) setPush(next);
  }, []);

  return { push, setPush: set, reread };
}
