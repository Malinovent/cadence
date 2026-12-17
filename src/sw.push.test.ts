// @vitest-environment jsdom
// The notification half of the service worker, tested as plain functions: what a push shows, and
// what a tap on it does. `self.registration` and `self.clients` are stubbed as globals, which is
// all the handlers touch — no worker environment needed.
import { afterEach, describe, expect, it, vi } from "vitest";
import { onNotificationClick, onPush } from "./sw.push";

const SCOPE = "https://rebalanceweek.com/app/";

type Shown = { title: string; options: NotificationOptions };
type FakeWindow = { url: string; focus: () => Promise<unknown> };

/** Stubs the two worker globals the handlers use and hands back what they were asked to do. */
const worker = (windows: FakeWindow[] = []) => {
  const shown: Shown[] = [];
  const openWindow = vi.fn(async () => null);
  vi.stubGlobal("registration", {
    scope: SCOPE,
    showNotification: async (title: string, options: NotificationOptions) => {
      shown.push({ title, options });
    },
  });
  vi.stubGlobal("clients", { matchAll: async () => windows, openWindow });
  return { shown, openWindow };
};

/** A push event carrying `payload` as JSON, or no payload at all when it is undefined. */
const pushEvent = (payload?: unknown) => {
  const waited: Promise<unknown>[] = [];
  const event = {
    data: payload === undefined ? null : { json: () => payload },
    waitUntil: (p: Promise<unknown>) => void waited.push(p),
  };
  return { event, settled: () => Promise.all(waited) };
};

const clickEvent = () => {
  const waited: Promise<unknown>[] = [];
  const close = vi.fn();
  const event = { notification: { close }, waitUntil: (p: Promise<unknown>) => void waited.push(p) };
  return { event, close, settled: () => Promise.all(waited) };
};

afterEach(() => vi.unstubAllGlobals());

describe("the service worker's push handler", () => {
  it("shows the notification the server sent", async () => {
    const { shown } = worker();
    const push = pushEvent({ title: "Rest", body: "Rest starts in 25 minutes", blockId: "b-1" });

    onPush(push.event);
    await push.settled();

    expect(shown).toHaveLength(1);
    expect(shown[0].title).toBe("Rest");
    expect(shown[0].options.body).toBe("Rest starts in 25 minutes");
    expect(shown[0].options.tag).toBe("b-1");
    expect(shown[0].options.icon).toBeTruthy();
  });

  it("gives two blocks at the same minute two notifications", async () => {
    // Review Focus 5: different blockIds -> different tags, so neither replaces the other
    const { shown } = worker();
    const rest = pushEvent({ title: "Rest", body: "Rest starts now", blockId: "b-1" });
    const walk = pushEvent({ title: "Walk", body: "Walk starts now", blockId: "b-2" });

    onPush(rest.event);
    onPush(walk.event);
    await Promise.all([rest.settled(), walk.settled()]);

    expect(shown.map((s) => s.title)).toEqual(["Rest", "Walk"]);
    expect(new Set(shown.map((s) => s.options.tag)).size).toBe(2);
  });

  it("shows nothing when the push carries no reminder", async () => {
    // The worker never invents a line: the title and body are written on the server in the person's
    // own language, so an empty or unreadable push has nothing to say in any language.
    const { shown } = worker();
    const empty = pushEvent();
    const titleless = pushEvent({ body: "Rest starts now", blockId: "b-1" });
    const broken = pushEvent();
    broken.event.data = {
      json: () => {
        throw new SyntaxError("not JSON");
      },
    };

    onPush(empty.event);
    onPush(titleless.event);
    onPush(broken.event);
    await Promise.all([empty.settled(), titleless.settled(), broken.settled()]);

    expect(shown).toEqual([]);
  });
});

describe("the service worker's notification tap", () => {
  it("focuses an open Rebalance on click instead of opening a second one", async () => {
    const mine = { url: `${SCOPE}#week`, focus: vi.fn(async () => null) };
    const someoneElse = { url: "https://example.com/", focus: vi.fn(async () => null) };
    const { openWindow } = worker([someoneElse, mine]);
    const click = clickEvent();

    onNotificationClick(click.event);
    await click.settled();

    expect(mine.focus).toHaveBeenCalledTimes(1);
    expect(someoneElse.focus).not.toHaveBeenCalled();
    expect(openWindow).not.toHaveBeenCalled();
    expect(click.close).toHaveBeenCalledTimes(1);
  });

  it("opens Rebalance at its own base when no window is open", async () => {
    // the app is served under /app/ (or /cadence/): openWindow("/") would land on the site, not here
    const { openWindow } = worker([]);
    const click = clickEvent();

    onNotificationClick(click.event);
    await click.settled();

    expect(openWindow).toHaveBeenCalledWith(SCOPE);
  });
});
