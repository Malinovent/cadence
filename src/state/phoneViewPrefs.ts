// The phone shows one day or the whole week (JP, 2026-11-08); remembered on this device.
const KEY = "cadence:ui:phoneView";

export type PhoneView = "day" | "week";

export function readPhoneView(): PhoneView {
  try {
    return localStorage.getItem(KEY) === "week" ? "week" : "day";
  } catch {
    return "day";
  }
}

export function writePhoneView(v: PhoneView): void {
  try {
    localStorage.setItem(KEY, v);
  } catch {
    // private mode: it just isn't remembered
  }
}

// The phone's day as a calendar or a list (JP, 2026-12-16); remembered on this device.
const DAY_AS_KEY = "cadence:ui:dayAs";

export type DayAs = "calendar" | "list";

export function readDayAs(): DayAs {
  try {
    return localStorage.getItem(DAY_AS_KEY) === "list" ? "list" : "calendar";
  } catch {
    return "calendar";
  }
}

export function writeDayAs(v: DayAs): void {
  try {
    localStorage.setItem(DAY_AS_KEY, v);
  } catch {
    // private mode: it just isn't remembered
  }
}

// Next week: "Start blank" picked for the week starting on this Monday (YYYY-MM-DD), on this device
const BLANK_KEY = "cadence:ui:blankWeek";

export function readBlankWeek(): string | null {
  try {
    return localStorage.getItem(BLANK_KEY);
  } catch {
    return null;
  }
}

export function writeBlankWeek(start: string): void {
  try {
    localStorage.setItem(BLANK_KEY, start);
  } catch {
    // private mode: it just isn't remembered
  }
}
