// DrawAnything engine unit tests — run with: npm test
// Covers the pure logic that can be verified without a camera:
// homography math, the touch state machine (tap fires once, hover never
// fires, slider tracks, holds release), layout validation, label binding.

import { homographyFrom4, applyH, invertH } from "../src/lib/homography";
import { TouchEngine, type TouchEvent } from "../src/lib/touch";
import { DEMO_LAYOUT, validateLayout } from "../src/lib/types";
import { actionForLabel, bindingsToControls, heuristicBind } from "../src/lib/binding";
import { DriftMonitor, zncc1d } from "../src/lib/drift";
import { bridge } from "../src/lib/bridge";
import { AudioEngine } from "../src/lib/audio";
import parseHandler from "../api/parse";
import type { Control } from "../src/lib/types";

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, extra = "") {
  if (cond) {
    pass++;
    console.log(`  ok  ${name}`);
  } else {
    fail++;
    console.log(`FAIL  ${name} ${extra}`);
  }
}

// ---------------------------------------------------------- homography
{
  const src: [number, number][] = [[120, 90], [560, 70], [590, 420], [95, 445]];
  const dst: [number, number][] = [[0, 0], [1, 0], [1, 1], [0, 1]];
  const H = homographyFrom4(src, dst)!;
  let maxErr = 0;
  for (let i = 0; i < 4; i++) {
    const [u, v] = applyH(H, src[i][0], src[i][1]);
    maxErr = Math.max(maxErr, Math.abs(u - dst[i][0]), Math.abs(v - dst[i][1]));
  }
  check("homography maps corners exactly", maxErr < 1e-6, `err=${maxErr}`);
  const inv = invertH(H)!;
  const [x, y] = applyH(inv, 0.5, 0.5);
  const [u2, v2] = applyH(H, x, y);
  check("homography inverse round-trips", Math.abs(u2 - 0.5) < 1e-6 && Math.abs(v2 - 0.5) < 1e-6);
}


{
  // Degenerate correspondences must fail cleanly (null), never NaN matrices:
  // a mis-detected sheet corner set feeds straight into this.
  check("collinear corners yield no homography",
    homographyFrom4([[0, 0], [1, 0], [2, 0], [3, 0]], [[0, 0], [1, 0], [1, 1], [0, 1]]) === null);
  check("duplicate corners yield no homography",
    homographyFrom4([[0, 0], [0, 0], [1, 1], [0, 1]], [[0, 0], [1, 0], [1, 1], [0, 1]]) === null);
  check("singular matrix has no inverse", invertH([1, 2, 3, 2, 4, 6, 0, 0, 1]) === null);
  const [ix, iy] = applyH([1, 0, 0, 0, 1, 0, 0, 0, 1], 0.3, 0.7);
  check("identity homography is a no-op", ix === 0.3 && iy === 0.7);
}

// ---------------------------------------------------------- touch engine
const pad: Control = { id: "p1", k: "drum", l: "KICK", a: "aud.kick", r: [0.4, 0.4, 0.2, 0.2] };
const slider: Control = { id: "s1", k: "sld", l: "VOL", a: "os.vol", r: [0.05, 0.1, 0.08, 0.8], o: "v" };
const wasd: Control = { id: "w1", k: "key", l: "W", a: "os.hold.W", r: [0.75, 0.1, 0.12, 0.2] };

function run(frames: { tip: { u: number; v: number } | null; occ: number; speed: number }[], controls: Control[]) {
  const eng = new TouchEngine(controls);
  const events: TouchEvent[] = [];
  eng.onEvent = (e) => events.push(e);
  let t = 0;
  for (const f of frames) {
    t += 33;
    eng.frame({ t, tip: f.tip, occ: f.occ, speed: f.speed });
  }
  return events;
}

{
  // a real tap: fast approach into the pad, abrupt stop, strong occlusion
  const frames = [
    { tip: { u: 0.5, v: 0.2 }, occ: 0.05, speed: 0.4 },
    { tip: { u: 0.5, v: 0.32 }, occ: 0.1, speed: 2.6 },
    { tip: { u: 0.5, v: 0.44 }, occ: 0.3, speed: 2.2 },
    { tip: { u: 0.5, v: 0.5 }, occ: 0.72, speed: 0.2 },
    { tip: { u: 0.5, v: 0.5 }, occ: 0.7, speed: 0.1 },
    { tip: { u: 0.5, v: 0.42 }, occ: 0.2, speed: 1.4 },
    { tip: { u: 0.5, v: 0.3 }, occ: 0.05, speed: 1.2 },
  ];
  const ev = run(frames, [pad]);
  const downs = ev.filter((e) => e.type === "down");
  check("tap fires exactly one down", downs.length === 1, `got ${downs.length}`);
  check("tap produces an up after release", ev.some((e) => e.type === "up"));
  check("tap velocity is in range", downs.length === 1 && downs[0].type === "down" && downs[0].velocity > 0.3 && downs[0].velocity <= 1);
}

{
  // a hover: finger floats over the pad, slow drift, weak occlusion — never fires
  const frames = Array.from({ length: 30 }, (_, i) => ({
    tip: { u: 0.5, v: 0.5 + Math.sin(i / 4) * 0.01 },
    occ: 0.22,
    speed: 0.15,
  }));
  const ev = run(frames, [pad]);
  check("hover never fires", ev.filter((e) => e.type === "down").length === 0);
}

{
  // a slow deliberate press: low speed but very strong occlusion — fires
  const frames = [
    { tip: { u: 0.5, v: 0.46 }, occ: 0.2, speed: 0.3 },
    { tip: { u: 0.5, v: 0.5 }, occ: 0.55, speed: 0.25 },
    { tip: { u: 0.5, v: 0.5 }, occ: 0.88, speed: 0.1 },
    { tip: null, occ: 0, speed: 0 },
    { tip: null, occ: 0, speed: 0 },
  ];
  const ev = run(frames, [pad]);
  check("firm press fires", ev.filter((e) => e.type === "down").length === 1);
  check("hand loss releases the control", ev.some((e) => e.type === "up"));
}

{
  // slider: contact then drag — move events track position, latest near bottom
  const frames = [
    { tip: { u: 0.09, v: 0.2 }, occ: 0.3, speed: 2.0 },
    { tip: { u: 0.09, v: 0.3 }, occ: 0.75, speed: 0.2 },
    { tip: { u: 0.09, v: 0.5 }, occ: 0.7, speed: 0.6 },
    { tip: { u: 0.09, v: 0.8 }, occ: 0.7, speed: 0.6 },
    { tip: null, occ: 0, speed: 0 },
    { tip: null, occ: 0, speed: 0 },
  ];
  const ev = run(frames, [slider]);
  const moves = ev.filter((e) => e.type === "move");
  check("slider emits moves while dragging", moves.length >= 2, `got ${moves.length}`);
  const last = moves[moves.length - 1];
  check(
    "slider value follows the finger (bottom = low)",
    last && last.type === "move" && last.value < 0.25,
    last && last.type === "move" ? `value=${last.value}` : "no move"
  );
}

{
  // WASD hold: one down, one up, no repeats while held
  const frames = [
    { tip: { u: 0.81, v: 0.2 }, occ: 0.3, speed: 2.4 },
    { tip: { u: 0.81, v: 0.2 }, occ: 0.8, speed: 0.1 },
    ...Array.from({ length: 12 }, () => ({ tip: { u: 0.81, v: 0.2 }, occ: 0.8, speed: 0.05 })),
    { tip: { u: 0.81, v: 0.05 }, occ: 0.1, speed: 1.8 },
    { tip: null, occ: 0, speed: 0 },
    { tip: null, occ: 0, speed: 0 },
  ];
  const ev = run(frames, [wasd]);
  check("hold fires one down", ev.filter((e) => e.type === "down").length === 1);
  check("hold fires one up", ev.filter((e) => e.type === "up").length === 1);
}

{
  // down/up pairing: a held control removed mid-contact (layout hot-swap or
  // sheet re-lock via reset) must still emit its "up", or the bridge keeps
  // the os.hold key pressed forever. The "up" must also name the action
  // that was pressed, not a same-id replacement swapped in mid-hold.
  const pressW = (eng: TouchEngine) => {
    eng.frame({ t: 33, tip: { u: 0.81, v: 0.2 }, occ: 0.3, speed: 2.4 });
    eng.frame({ t: 66, tip: { u: 0.81, v: 0.2 }, occ: 0.8, speed: 0.1 });
  };
  const ups = (ev: TouchEvent[]) => ev.filter((e) => e.type === "up");

  const engReset = new TouchEngine([wasd]);
  const evReset: TouchEvent[] = [];
  engReset.onEvent = (e) => evReset.push(e);
  pressW(engReset);
  engReset.reset();
  check("reset releases a held control exactly once",
    ups(evReset).length === 1 && ups(evReset)[0].control.a === "os.hold.W",
    `events=${evReset.map((e) => e.type).join(",")}`);

  const engRemove = new TouchEngine([wasd]);
  const evRemove: TouchEvent[] = [];
  engRemove.onEvent = (e) => evRemove.push(e);
  pressW(engRemove);
  engRemove.setControls([pad]);
  check("removing a held control releases it",
    ups(evRemove).length === 1 && ups(evRemove)[0].control.a === "os.hold.W",
    `events=${evRemove.map((e) => e.type).join(",")}`);

  const engSwap = new TouchEngine([wasd]);
  const evSwap: TouchEvent[] = [];
  engSwap.onEvent = (e) => evSwap.push(e);
  pressW(engSwap);
  engSwap.setControls([{ ...wasd, a: "os.hold.A" }]);
  engSwap.frame({ t: 99, tip: null, occ: 0, speed: 0 });
  engSwap.frame({ t: 132, tip: null, occ: 0, speed: 0 });
  check("up after a same-id swap releases the originally pressed action",
    ups(evSwap).length === 1 && ups(evSwap)[0].control.a === "os.hold.W",
    `ups=${ups(evSwap).map((e) => e.control.a).join(",")}`);
}

// ---------------------------------------------------------- validation + binding
{
  check("demo layout validates", validateLayout(DEMO_LAYOUT) !== null);
  check("layout with a rogue action is rejected", validateLayout({ v: 1, c: [{ id: "x", k: "btn", l: "X", a: "os.exec.rm", r: [0, 0, 0.1, 0.1] }] }) === null);
  const one = (over: Record<string, unknown>) => ({
    v: 1,
    c: [{ id: "x", k: "btn", l: "X", a: "os.mute", r: [0.1, 0.1, 0.2, 0.2], ...over }],
  });
  check("layout with duplicate control ids is rejected", validateLayout({
    v: 1,
    c: [
      { id: "x", k: "btn", l: "X", a: "os.mute", r: [0.1, 0.1, 0.2, 0.2] },
      { id: "x", k: "btn", l: "Y", a: "os.mute", r: [0.5, 0.1, 0.2, 0.2] },
    ],
  }) === null);
  check("layout with an empty control id is rejected", validateLayout(one({ id: "  " })) === null);
  check("layout with zero-width control is rejected", validateLayout(one({ r: [0.1, 0.1, 0, 0.2] })) === null);
  check("layout with negative-height control is rejected", validateLayout(one({ r: [0.1, 0.1, 0.2, -0.1] })) === null);
  check("layout with control extending past the sheet is rejected", validateLayout(one({ r: [0.9, 0.1, 0.2, 0.2] })) === null);
  check("layout with control at the sheet edge validates", validateLayout(one({ r: [0.85, 0.8, 0.15, 0.2] })) !== null);
  check("MUTE label maps to os.mute", actionForLabel("MUTE", "button").a === "os.mute");
  check("W label maps to a hold", actionForLabel("W", "key").a === "os.hold.W");
  check("KICK label maps to the kick drum", actionForLabel("KICK", "pad").a === "aud.kick");
  const binds = heuristicBind([
    { i: 1, r: [0.05, 0.1, 0.06, 0.75] },
    { i: 2, r: [0.3, 0.3, 0.2, 0.25] },
    { i: 3, r: [0.6, 0.3, 0.18, 0.2] },
  ]);
  check("tall thin region binds as the volume slider", binds[0].k === "sld" && binds[0].a === "os.vol");
  check("first squarish region binds as the dial", binds[1].k === "dial" && binds[1].a === "aud.filter");
  check("next square region binds as a drum", binds[2].k === "drum");
}



{
  check("digit label maps to that key", actionForLabel("5", "key").a === "os.key.5");
  check("open hat label maps to the open hat", actionForLabel("OPEN HAT", "pad").a === "aud.hato");
  check("floor tom label maps to the floor tom", actionForLabel("FLOOR TOM", "pad").a === "aud.toml");
  check("space label maps to the space key", actionForLabel("space", "key").a === "os.key.SPACE");
  // keyword matching is word-boundary based: words that merely contain a
  // keyword must not become that action (CENTER used to press ENTER)
  check("labels containing a keyword as substring do not bind to it",
    ["CENTER", "CUSTOM", "DISPLAY", "PRIME", "COMMUTE", "REVOLUTION"]
      .every((l) => actionForLabel(l, "button").a === "aud.snare"));
  check("backspace label maps to the back key, not space",
    actionForLabel("BACKSPACE", "key").a === "os.key.BACK");
  check("volume and hyphenated/compound hat labels still bind",
    actionForLabel("VOLUME", "slider").a === "os.vol" &&
    actionForLabel("OPEN-HAT", "pad").a === "aud.hato" &&
    actionForLabel("HIHAT", "pad").a === "aud.hatc");
  check("heuristic bind of no candidates is empty", heuristicBind([]).length === 0);
  const controls = bindingsToControls(
    [{ i: 7, r: [0.1, 0.1, 0.2, 0.2] }, { i: 9, r: [0.5, 0.1, 0.2, 0.2] }],
    [{ i: 9, k: "btn", l: "MUTE", a: "os.mute" }],
  );
  check("bindingsToControls keeps candidate order and ids",
    controls[0].id === "c1" && controls[1].id === "c2" && controls[1].a === "os.mute");
  check("bindingsToControls falls back to a heuristic for unbound candidates",
    controls[0].a.length > 0 && controls[0].l.length > 0);
}

// ---------------------------------------------------------- drift monitor
{
  const ramp = new Float32Array([0, 40, 90, 160, 255]);
  check("zncc of a profile with itself is 1", Math.abs(zncc1d(ramp, ramp) - 1) < 1e-9);
  const inverted = new Float32Array([255, 215, 165, 95, 0]);
  check("zncc of an inverted profile is -1", Math.abs(zncc1d(ramp, inverted) + 1) < 1e-9);
  check("zncc of a flat profile is 0, not NaN", zncc1d(new Float32Array([7, 7, 7]), ramp) === 0);
  check("zncc of empty profiles is 0, not NaN", zncc1d(new Float32Array(0), new Float32Array(0)) === 0);

  // Synthetic frame: dark desk, bright sheet rectangle. ImageData is only
  // read through width/height/data, so a plain object stands in for it.
  const W = 200;
  const H = 160;
  const frame = (sheetX: number, sheetY: number) => {
    const data = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        const onSheet = x >= sheetX && x < sheetX + 120 && y >= sheetY && y < sheetY + 90;
        const v = onSheet ? 240 : 30;
        data[i] = v;
        data[i + 1] = v;
        data[i + 2] = v;
        data[i + 3] = 255;
      }
    }
    return { width: W, height: H, data } as unknown as ImageData;
  };
  const corners: [number, number][] = [[40, 35], [160, 35], [160, 125], [40, 125]];
  const mon = new DriftMonitor();
  check("drift check before reference never warns", mon.check(frame(40, 35), corners) === false);
  mon.setReference(frame(40, 35), corners);
  check("drift monitor sees contrast on all sheet edges", mon.activeEdges() === 4, `got ${mon.activeEdges()}`);
  check("unmoved sheet does not warn", mon.check(frame(40, 35), corners) === false);
  check("sheet shifted by 12px warns", mon.check(frame(52, 35), corners) === true);
  const blank = new DriftMonitor();
  blank.setReference(frame(-500, -500), corners);
  check("low-contrast reference has no active edges", blank.activeEdges() === 0);
  check("low-contrast reference never warns", blank.check(frame(40, 35), corners) === false);
}

// ---------------------------------------------------------- audio guards
{
  // Non-finite control values must never reach Web Audio (setTargetAtTime
  // throws on NaN in browsers) nor poison stored state.
  const eng = new AudioEngine() as any;
  const masterVals: number[] = [];
  const filterVals: number[] = [];
  const drumGains: number[] = [];
  eng.ctx = {
    currentTime: 0,
    baseLatency: NaN,
    outputLatency: undefined,
    createBufferSource: () => ({
      buffer: null,
      playbackRate: { value: 1 },
      connect: () => undefined,
      start: () => undefined,
    }),
    createGain: () => ({
      gain: { set value(v: number) { drumGains.push(v); } },
      connect: () => undefined,
    }),
  };
  eng.master = { gain: { setTargetAtTime: (v: number) => masterVals.push(v) } };
  eng.filter = { frequency: { setTargetAtTime: (v: number) => filterVals.push(v) } };
  eng.drumBus = {};
  eng.buffers.set("kick:hard", [{}]);

  eng.setLocalVolume(NaN);
  eng.setMuted(false);
  check("NaN volume does not poison master gain",
    masterVals.length === 1 && Number.isFinite(masterVals[0]), `got ${masterVals}`);
  eng.setLocalVolume(2);
  check("volume above 1 clamps to full gain", masterVals[masterVals.length - 1] === 1);
  eng.setFilterNorm(NaN);
  check("NaN filter norm is ignored, not sent to Web Audio", filterVals.length === 0);
  eng.setFilterNorm(2);
  eng.setFilterNorm(-1);
  check("filter norm clamps to 180Hz..18kHz", filterVals.join() === "18000,180", `got ${filterVals}`);
  eng.triggerDrum("kick", NaN);
  eng.triggerDrum("kick", 5);
  check("NaN/over-range drum velocity yields a finite in-range gain",
    drumGains.length === 2 && Math.abs(drumGains[0] - 0.87) < 1e-9 && drumGains[1] === 1,
    `got ${drumGains}`);
  check("latency is 0, not NaN, when the browser reports none", eng.latencyMs() === 0);
}

// ---------------------------------------------------------- bridge client
{
  // The 3s reconnect timer must not open parallel sockets while one is
  // connecting/open, and a stale socket closing must not flip live status.
  const sockets: any[] = [];
  let tick: () => void = () => undefined;
  class FakeWS {
    static CONNECTING = 0;
    static OPEN = 1;
    readyState = 0;
    onopen: (() => void) | null = null;
    onclose: (() => void) | null = null;
    onerror: (() => void) | null = null;
    sent: string[] = [];
    constructor() {
      sockets.push(this);
    }
    send(m: string) {
      this.sent.push(m);
    }
    close() {
      this.readyState = 3;
      this.onclose?.();
    }
  }
  const g = globalThis as any;
  const realWS = g.WebSocket;
  const realWindow = g.window;
  g.WebSocket = FakeWS;
  g.window = {
    setInterval: (fn: () => void) => {
      tick = fn;
      return 1;
    },
  };
  const statuses: boolean[] = [];
  bridge.onStatus = (ok) => statuses.push(ok);
  bridge.start();
  tick();
  tick();
  check("bridge opens one socket while connecting", sockets.length === 1, `got ${sockets.length}`);
  sockets[0].readyState = FakeWS.OPEN;
  sockets[0].onopen();
  tick();
  tick();
  check("bridge retry timer does not pile up sockets while open", sockets.length === 1, `got ${sockets.length}`);
  check("bridge reports connected once", bridge.connected && statuses.join() === "true");
  check("bridge send goes over the open socket", bridge.send({ t: "mute" }) && sockets[0].sent.length === 1);
  sockets[0].close();
  check("bridge reports disconnect on close", !bridge.connected && statuses.join() === "true,false");
  tick();
  check("bridge reconnects after close", sockets.length === 2, `got ${sockets.length}`);
  sockets[1].readyState = FakeWS.OPEN;
  sockets[1].onopen();
  sockets[0].onclose?.(); // stale socket closing late
  check("stale socket close does not flip live status", bridge.connected && statuses.join() === "true,false,true");
  g.WebSocket = realWS;
  g.window = realWindow;
  bridge.onStatus = null;
}

// ---------------------------------------------------------- /api/parse validation
{
  const call = async (body: unknown) => {
    let status = 0;
    let payload: any = null;
    const res = {
      status(c: number) {
        status = c;
        return this;
      },
      json(p: unknown) {
        payload = p;
        return this;
      },
    };
    await parseHandler({ method: "POST", body }, res);
    return { status, payload };
  };
  const img = "data:image/jpeg;base64,x";
  const good = [
    { i: 1, r: [0.1, 0.1, 0.2, 0.2] },
    { i: 2, r: [0.5, 0.1, 0.2, 0.2] },
  ];
  const prevKey = process.env.NEBIUS_API_KEY;
  process.env.NEBIUS_API_KEY = "test-key";
  const realFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls++;
    return {
      ok: true,
      json: async () => ({
        choices: [
          {
            message: {
              content: JSON.stringify({
                bindings: [
                  { i: 1, k: "drum", l: "KICK", a: "aud.kick" },
                  { i: 1, k: "btn", l: "MUTE", a: "os.mute" }, // duplicate id
                  { i: 99, k: "btn", l: "MUTE", a: "os.mute" }, // unknown id
                  { i: 2, k: "key", l: "W", a: "os.hold.W" },
                ],
                unboxed: [
                  { k: "btn", l: "FLAT", a: "os.mute", r: [0.1, 0.8, 0, 0.1] }, // zero area
                  { k: "btn", l: "OFF", a: "os.mute", r: [0.95, 0.8, 0.2, 0.1] }, // off sheet
                  { k: "btn", l: "MUTE", a: "os.mute", r: [0.1, 0.8, 0.15, 0.1] },
                ],
              }),
            },
          },
        ],
      }),
    };
  }) as any;

  // Malformed candidates must be a clean 400, never an unhandled throw,
  // and must not spend a VLM call.
  for (const [name, candidates] of [
    ["missing bbox", [{ i: 1 }]],
    ["null entry", [null]],
    ["duplicate ids", [good[0], good[0]]],
    ["zero-area box", [{ i: 1, r: [0.1, 0.1, 0, 0.2] }]],
    ["non-finite box", [{ i: 1, r: [0.1, 0.1, NaN, 0.2] }]],
    ["empty list", []],
  ] as const) {
    const r = await call({ markedImage: img, candidates });
    check(`parse rejects candidates with ${name}`, r.status === 400, `status=${r.status}`);
  }
  check("parse does not call the VLM for malformed candidates", fetchCalls === 0);

  const ok = await call({ markedImage: img, candidates: good });
  check("parse keeps one binding per known candidate",
    ok.status === 200 && ok.payload.bindings.length === 2 &&
      ok.payload.bindings[0].a === "aud.kick" && ok.payload.bindings[1].a === "os.hold.W",
    JSON.stringify(ok.payload));
  check("parse drops zero-area/off-sheet unboxed boxes, keeps the good one",
    ok.payload.unboxed.length === 1 && ok.payload.unboxed[0].l === "MUTE",
    JSON.stringify(ok.payload.unboxed));

  globalThis.fetch = realFetch;
  if (prevKey === undefined) delete process.env.NEBIUS_API_KEY;
  else process.env.NEBIUS_API_KEY = prevKey;
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
