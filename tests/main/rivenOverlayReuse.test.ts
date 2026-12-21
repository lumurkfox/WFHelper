import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  OVERLAY_INTERACTION_MODE,
  RIVEN_SIMILAR_LISTINGS,
  RIVEN_SIMILAR_UNAVAILABLE,
} from "../../config/shared/ipcChannels";

interface FakeController {
  options: { onPresentationEnd?: () => void };
  anchor: { sourceDisplayId: string };
  positionOverlayWindow: ReturnType<typeof vi.fn>;
  showOverlayWindowInactive: ReturnType<typeof vi.fn>;
  createOverlayWindow: ReturnType<typeof vi.fn>;
  setOverlayInteractiveMode: ReturnType<typeof vi.fn>;
  getAnchorMeta: () => { sourceDisplayId: string };
  isKeepMappedActive: () => boolean;
  isOverlayWindowVisible: () => boolean;
  markRendererReady: ReturnType<typeof vi.fn>;
  hideOverlayWindow: ReturnType<typeof vi.fn>;
  getOverlayBoundsForActiveDisplay: ReturnType<typeof vi.fn>;
  isHiddenByUnfocus: () => boolean;
  hideForUnfocus: ReturnType<typeof vi.fn>;
  restoreAfterUnfocus: ReturnType<typeof vi.fn>;
}

const state = vi.hoisted(() => ({
  controllers: [] as unknown[],
  keepMapped: true,
  visible: true,
  destroyLeft: vi.fn(),
  destroyRight: vi.fn(),
  returnFocus: vi.fn(() => true),
  searchSimilar: vi.fn(),
  gradeWfmContract: vi.fn(),
  weaponNames: new Map<string, string>(),
}));

vi.mock("electron", () => ({
  app: { getAppPath: () => "D:/app" },
  BrowserWindow: { getFocusedWindow: () => null, getAllWindows: () => [] },
  screen: {},
  shell: {},
}));
vi.mock("../../services/logger", () => ({
  withScope: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));
vi.mock("../../services/windowSecurity", () => ({ hardenBrowserWindowNavigation: vi.fn() }));
vi.mock("../../ipc/ipcSecurity", () => ({
  assertRivenOverlayRendererSender: vi.fn(),
  onAuthorized: vi.fn(),
}));
vi.mock("../../ipc/overlay/windows", () => ({
  createOverlayWindowBoundsChangeHandler: () => vi.fn(),
  createOverlayWindowsController: (options: { onPresentationEnd?: () => void }) => {
    const label = state.controllers.length === 0 ? "left" : "right";
    const controller: FakeController = {
      options,
      anchor: { sourceDisplayId: label },
      positionOverlayWindow: vi.fn(),
      showOverlayWindowInactive: vi.fn(),
      createOverlayWindow: vi.fn(),
      setOverlayInteractiveMode: vi.fn(),
      getAnchorMeta: () => controller.anchor,
      isKeepMappedActive: () => state.keepMapped,
      isOverlayWindowVisible: () => state.visible,
      markRendererReady: vi.fn(),
      hideOverlayWindow: vi.fn(),
      getOverlayBoundsForActiveDisplay: vi.fn(),
      isHiddenByUnfocus: () => false,
      hideForUnfocus: vi.fn(() => false),
      restoreAfterUnfocus: vi.fn(() => false),
    };
    state.controllers.push(controller);
    return controller;
  },
}));
vi.mock("../../ipc/overlay/zOrder", () => ({
  applyOverlayZOrder: vi.fn(),
  canRaiseOverlayWindows: () => true,
  registerZOrderSubscriber: vi.fn(),
  returnFocusToWarframe: state.returnFocus,
  syncOverlayWindowZOrder: vi.fn(),
  syncUnfocusHide: vi.fn(),
}));
vi.mock("../../ipc/overlay/rivenSession", () => ({
  setEventRecorder: vi.fn(),
  createScanGeneration: () => ({
    begin: () => 1,
    invalidate: vi.fn(),
    isCurrent: () => true,
    current: () => 1,
  }),
  startSession: vi.fn(),
  endSession: vi.fn(),
  onInitialStats: vi.fn(),
  onRollConfirmed: vi.fn(),
  onRollFailed: vi.fn(),
  onRollResult: vi.fn(),
  onChoiceMade: vi.fn(),
}));
vi.mock("../../ipc/overlay/rivenScan", () => ({
  abortRivenScans: vi.fn(),
  resetRivenScanAbort: vi.fn(),
  scanInitialCard: vi.fn(async () => ({ stats: [], rawText: "", titleText: "" })),
  scanNewRoll: vi.fn(),
  scanChoiceRescan: vi.fn(),
}));
vi.mock("../../ipc/overlay/rivenWeaponLabel", () => ({
  readFitsInWeapon: vi.fn(),
  readFitsInWeaponSmallUi: vi.fn(),
  shouldApplyLabelWeapon: vi.fn(() => false),
}));
vi.mock("../../services/screenCapture", () => ({ captureScreenFast: vi.fn() }));
vi.mock("../../services/rivenData", () => ({
  findWeaponInText: vi.fn(),
  getRivenFamilySlug: vi.fn(() => "akarius"),
  getWeaponNameByUniqueName: (path: string) => state.weaponNames.get(path),
  isMeleeWeapon: vi.fn(() => false),
}));
vi.mock("../../services/rivenGrading", () => ({
  gradeRiven: vi.fn(),
  gradeWfmContract: state.gradeWfmContract,
  correctScannedStats: vi.fn((_weapon: string, stats: unknown[]) => ({ stats })),
}));
vi.mock("../../services/rivenBestAttributes", () => ({
  ensureRivenGoodRollsLoaded: vi.fn(async () => {}),
  getBestAttributes: vi.fn(),
}));
vi.mock("../../services/wfmRivenSearch", () => ({
  searchSimilarRivens: state.searchSimilar,
  similarListingPool: (listings: unknown[]) => listings,
}));
vi.mock("../../services/warframeStatus", () => ({
  isOwnProcessForeground: () => false,
  isWarframeWindowFocusedLinux: () => true,
  isWindowTopmost: () => true,
}));
vi.mock("../../services/eeLogPath", () => ({ resolveWarframeUiScale: () => 1 }));
vi.mock("../../services/eeLogMonitor", () => ({
  forceEndRivenSession: vi.fn(),
  resumeRivenSession: vi.fn(),
}));

const fakeWindow = (destroy: ReturnType<typeof vi.fn>) => ({
  destroy,
  isDestroyed: () => false,
  isAlwaysOnTop: () => true,
  getNativeWindowHandle: () => Buffer.alloc(0),
  webContents: { id: 1, send: vi.fn(), on: vi.fn(), once: vi.fn() },
});

vi.mock("../../ipc/context", () => ({
  default: {
    overlaySettings: { rivenOverlayEnabled: true },
    overlayThemeVars: {},
    overlayInteractiveMode: false,
    rivenOverlayLeftWindow: null as unknown,
    rivenOverlayRightWindow: null as unknown,
  },
}));

import ctx from "../../ipc/context";
import {
  isRivenInteractiveMode,
  onRivenSessionClose,
  onRivenSessionOpen,
  onRivenWeaponPath,
  setRivenInteractiveMode,
} from "../../ipc/rivenOverlayIpc";

function controllers(): FakeController[] {
  return state.controllers as FakeController[];
}

describe("riven panels reused by a second session", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    state.keepMapped = true;
    state.visible = true;
    state.destroyLeft = vi.fn();
    state.destroyRight = vi.fn();
    (ctx as unknown as Record<string, unknown>).rivenOverlayLeftWindow = fakeWindow(
      state.destroyLeft,
    );
    (ctx as unknown as Record<string, unknown>).rivenOverlayRightWindow = fakeWindow(
      state.destroyRight,
    );
    for (const controller of controllers()) {
      controller.positionOverlayWindow.mockClear();
      controller.showOverlayWindowInactive.mockClear();
      controller.createOverlayWindow.mockClear();
    }
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("repositions the kept panels instead of rebuilding them", () => {
    onRivenSessionOpen();

    expect(controllers()).toHaveLength(2);
    for (const controller of controllers()) {
      expect(controller.positionOverlayWindow).toHaveBeenCalledWith(controller.anchor);
      expect(controller.showOverlayWindowInactive).toHaveBeenCalled();
      expect(controller.createOverlayWindow).not.toHaveBeenCalled();
    }
    expect(state.destroyLeft).not.toHaveBeenCalled();
    expect(state.destroyRight).not.toHaveBeenCalled();
  });

  it("repositions before the panels are shown", () => {
    onRivenSessionOpen();

    for (const controller of controllers()) {
      expect(controller.positionOverlayWindow.mock.invocationCallOrder[0]).toBeLessThan(
        controller.showOverlayWindowInactive.mock.invocationCallOrder[0]!,
      );
    }
  });

  it("still rebuilds hidden panels when keep-mapped mode is off", () => {
    state.keepMapped = false;
    state.visible = false;

    onRivenSessionOpen();

    expect(state.destroyLeft).toHaveBeenCalled();
    expect(state.destroyRight).toHaveBeenCalled();
    for (const controller of controllers()) {
      expect(controller.createOverlayWindow).toHaveBeenCalled();
    }
  });
});

describe("riven interactive mode ends with the panels", () => {
  type SendMock = ReturnType<typeof vi.fn>;
  const panels = () =>
    [ctx.rivenOverlayLeftWindow, ctx.rivenOverlayRightWindow] as unknown as Array<{
      webContents: { send: SendMock };
    }>;
  const interactionEvents = (send: SendMock) =>
    send.mock.calls.filter(([channel]) => channel === OVERLAY_INTERACTION_MODE);

  beforeEach(() => {
    vi.useFakeTimers();
    state.visible = true;
    state.keepMapped = true;
    (ctx as unknown as Record<string, unknown>).rivenOverlayLeftWindow = fakeWindow(vi.fn());
    (ctx as unknown as Record<string, unknown>).rivenOverlayRightWindow = fakeWindow(vi.fn());
    setRivenInteractiveMode(true);
    for (const controller of controllers()) controller.setOverlayInteractiveMode.mockClear();
    for (const panel of panels()) panel.webContents.send.mockClear();
    state.returnFocus.mockClear();
  });

  afterEach(() => {
    ctx.overlayInteractiveMode = false;
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("leaves focus with a reward overlay the player is still using", () => {
    ctx.overlayInteractiveMode = true;

    onRivenSessionClose();

    expect(isRivenInteractiveMode()).toBe(false);
    expect(state.returnFocus).not.toHaveBeenCalled();
  });

  it("a closed session leaves both panels click-through and tells their renderers", () => {
    onRivenSessionClose();

    expect(isRivenInteractiveMode()).toBe(false);
    for (const controller of controllers()) {
      expect(controller.hideOverlayWindow).toHaveBeenCalled();
      expect(controller.setOverlayInteractiveMode).toHaveBeenLastCalledWith(false, {
        focus: true,
      });
    }
    for (const panel of panels()) {
      expect(interactionEvents(panel.webContents.send)).toEqual([
        [OVERLAY_INTERACTION_MODE, { interactive: false }],
      ]);
    }
    expect(state.returnFocus).toHaveBeenCalledOnce();
  });

  it("ends when the last panel is hidden for good, not while one is still up", () => {
    controllers()[0].options.onPresentationEnd?.();
    expect(isRivenInteractiveMode()).toBe(true);

    state.visible = false;
    controllers()[1].options.onPresentationEnd?.();

    expect(isRivenInteractiveMode()).toBe(false);
    expect(state.returnFocus).toHaveBeenCalledOnce();
  });

  it("a reopened session starts click-through", () => {
    state.visible = false;

    onRivenSessionOpen();

    expect(isRivenInteractiveMode()).toBe(false);
    for (const controller of controllers()) {
      expect(controller.setOverlayInteractiveMode).toHaveBeenLastCalledWith(false);
    }
  });
});

describe("linux interactive default for riven panels", () => {
  type SendMock = ReturnType<typeof vi.fn>;
  const realPlatform = process.platform;
  const settings = () => ctx.overlaySettings as Record<string, unknown>;
  const setPlatform = (value: string) =>
    Object.defineProperty(process, "platform", { value, configurable: true });
  const panels = () =>
    [ctx.rivenOverlayLeftWindow, ctx.rivenOverlayRightWindow] as unknown as Array<{
      webContents: { send: SendMock };
    }>;
  const interactionEvents = (send: SendMock) =>
    send.mock.calls.filter(([channel]) => channel === OVERLAY_INTERACTION_MODE);

  function startWith(interactive: boolean): void {
    setRivenInteractiveMode(interactive);
    for (const controller of controllers()) {
      controller.setOverlayInteractiveMode.mockClear();
      controller.createOverlayWindow.mockClear();
    }
    for (const panel of panels()) panel.webContents.send.mockClear();
    state.returnFocus.mockClear();
  }

  beforeEach(() => {
    vi.useFakeTimers();
    state.keepMapped = true;
    state.visible = false;
    (ctx as unknown as Record<string, unknown>).rivenOverlayLeftWindow = fakeWindow(vi.fn());
    (ctx as unknown as Record<string, unknown>).rivenOverlayRightWindow = fakeWindow(vi.fn());
    settings().linuxOverlaysInteractive = true;
    setPlatform("linux");
  });

  afterEach(() => {
    setPlatform(realPlatform);
    delete settings().linuxOverlaysInteractive;
    ctx.overlayInteractiveMode = false;
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("a reopened session starts interactive and tells the kept renderers", () => {
    startWith(false);

    onRivenSessionOpen();

    expect(isRivenInteractiveMode()).toBe(true);
    for (const controller of controllers()) {
      expect(controller.setOverlayInteractiveMode).toHaveBeenCalledWith(true, { focus: false });
      expect(controller.setOverlayInteractiveMode).toHaveBeenLastCalledWith(true);
    }
    for (const panel of panels()) {
      expect(interactionEvents(panel.webContents.send)).toEqual([
        [OVERLAY_INTERACTION_MODE, { interactive: true }],
      ]);
    }
    expect(state.returnFocus).not.toHaveBeenCalled();
  });

  it("rebuilt panels open interactive and their new renderers are told", () => {
    state.keepMapped = false;
    startWith(true);

    onRivenSessionOpen();

    expect(isRivenInteractiveMode()).toBe(true);
    for (const controller of controllers()) {
      expect(controller.createOverlayWindow).toHaveBeenCalledOnce();
      expect(controller.setOverlayInteractiveMode).toHaveBeenLastCalledWith(true);
    }
    for (const panel of panels()) {
      expect(interactionEvents(panel.webContents.send)).toEqual([
        [OVERLAY_INTERACTION_MODE, { interactive: true }],
      ]);
    }
  });

  it("a closed session stays interactive for the next one", () => {
    startWith(true);

    onRivenSessionClose();

    expect(isRivenInteractiveMode()).toBe(true);
    for (const panel of panels()) expect(interactionEvents(panel.webContents.send)).toEqual([]);
    expect(state.returnFocus).not.toHaveBeenCalled();
  });

  it("is ignored on Windows", () => {
    setPlatform("win32");
    state.keepMapped = false;
    startWith(true);

    onRivenSessionOpen();

    expect(isRivenInteractiveMode()).toBe(false);
    for (const controller of controllers()) {
      expect(controller.setOverlayInteractiveMode).toHaveBeenLastCalledWith(false);
    }
    for (const panel of panels()) {
      expect(interactionEvents(panel.webContents.send)).toEqual([
        [OVERLAY_INTERACTION_MODE, { interactive: false }],
      ]);
    }
    expect(state.returnFocus).toHaveBeenCalledOnce();
  });
});

describe("similar listings reach the riven panels", () => {
  type SendMock = ReturnType<typeof vi.fn>;
  const sent = () =>
    (ctx.rivenOverlayLeftWindow as unknown as { webContents: { send: SendMock } }).webContents.send
      .mock.calls;
  let weaponCount = 0;

  /** Each call is a new weapon of the same family, so the detection is applied again. */
  async function detectWeapon(): Promise<void> {
    const path = `/Lotus/Weapons/Akarius${weaponCount++}`;
    state.weaponNames.set(path, `Akarius ${weaponCount}`);
    onRivenWeaponPath(path);
    await vi.waitFor(() => expect(state.searchSimilar).toHaveBeenCalled());
    await Promise.resolve();
  }

  beforeEach(() => {
    state.searchSimilar.mockReset();
    (ctx as unknown as Record<string, unknown>).rivenOverlayLeftWindow = fakeWindow(vi.fn());
    (ctx as unknown as Record<string, unknown>).rivenOverlayRightWindow = fakeWindow(vi.fn());
  });

  it("tells the panels warframe.market did not answer instead of staying silent", async () => {
    state.searchSimilar.mockResolvedValue({ status: "unavailable", reason: "clearance-empty" });

    await detectWeapon();

    await vi.waitFor(() =>
      expect(sent()).toContainEqual([RIVEN_SIMILAR_UNAVAILABLE, { reason: "clearance-empty" }]),
    );
    expect(sent().some(([channel]) => channel === RIVEN_SIMILAR_LISTINGS)).toBe(false);
  });

  it("sends a real empty answer as an empty list, never as unavailable", async () => {
    state.searchSimilar.mockResolvedValue({ status: "ok", listings: [] });

    await detectWeapon();

    await vi.waitFor(() => expect(sent()).toContainEqual([RIVEN_SIMILAR_LISTINGS, []]));
    expect(sent().some(([channel]) => channel === RIVEN_SIMILAR_UNAVAILABLE)).toBe(false);
  });

  it("attaches per-stat grades when sending similar listings to the overlay", async () => {
    state.gradeWfmContract.mockReturnValueOnce({
      overallGrade: "A",
      attributeGrade: "Good",
      stats: [
        { grade: "S", rollFloat: 0.99 },
        { grade: "C+", rollFloat: 0.3 },
      ],
    });
    state.searchSimilar.mockResolvedValue({
      status: "ok",
      listings: [
        {
          id: "graded-1",
          modRank: 8,
          stats: [
            { urlName: "critical_chance", name: "Critical Chance", value: 120, positive: true },
            { urlName: "zoom", name: "Zoom", value: -40, positive: false },
          ],
        },
      ],
    });

    await detectWeapon();

    await vi.waitFor(() =>
      expect(sent()).toContainEqual([
        RIVEN_SIMILAR_LISTINGS,
        [
          {
            id: "graded-1",
            modRank: 8,
            stats: [
              {
                urlName: "critical_chance",
                name: "Critical Chance",
                value: 120,
                positive: true,
                grade: "S",
              },
              {
                urlName: "zoom",
                name: "Zoom",
                value: -40,
                positive: false,
                grade: "C+",
              },
            ],
          },
        ],
      ]),
    );
  });

  describe("a search that settles after the weapon changed", () => {
    type Outcome = { status: string; listings?: unknown[]; reason?: string };
    const staleOutcomes: [string, Outcome][] = [
      ["unavailable", { status: "unavailable", reason: "clearance-empty" }],
      ["empty ok", { status: "ok", listings: [] }],
      ["ok with listings", { status: "ok", listings: [{ id: "stale-a" }] }],
    ];

    it.each(staleOutcomes)("drops weapon A's %s answer once B is showing", async (_name, stale) => {
      let settleA!: (value: Outcome) => void;
      state.searchSimilar
        .mockImplementationOnce(
          () =>
            new Promise<Outcome>((resolve) => {
              settleA = resolve;
            }),
        )
        .mockResolvedValueOnce({ status: "ok", listings: [{ id: "b-1" }] });

      await detectWeapon();
      await detectWeapon();
      await vi.waitFor(() =>
        expect(sent()).toContainEqual([RIVEN_SIMILAR_LISTINGS, [{ id: "b-1" }]]),
      );
      const before = sent().length;

      settleA(stale);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();

      expect(sent().slice(before)).toEqual([]);
      expect(sent().some(([channel]) => channel === RIVEN_SIMILAR_UNAVAILABLE)).toBe(false);
      expect(sent().filter(([channel]) => channel === RIVEN_SIMILAR_LISTINGS)).toEqual([
        [RIVEN_SIMILAR_LISTINGS, [{ id: "b-1" }]],
      ]);
    });

    it("drops a search that settles after the session closed", async () => {
      let settle!: (value: Outcome) => void;
      state.searchSimilar.mockImplementationOnce(
        () =>
          new Promise<Outcome>((resolve) => {
            settle = resolve;
          }),
      );

      await detectWeapon();
      onRivenSessionClose();
      const before = sent().length;
      settle({ status: "unavailable", reason: "clearance-empty" });
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();

      expect(sent().slice(before)).toEqual([]);
    });
  });
});
