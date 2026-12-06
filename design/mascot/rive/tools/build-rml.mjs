/* global console */
// Generates the Rive project for the pixel buddy from art.json and the shared
// motion spec (apps/web/src/mascot/rig/motion.ts, the same one the web app's
// TS renderer plays).
//
//   node design/mascot/rive/tools/extract-art.mjs   # parts first
//   node design/mascot/rive/tools/build-rml.mjs
//   ~/.rive/bin/rive design/mascot/rive/buddy --verify
//
// Writes design/mascot/rive/buddy/buddy.rml. The markup is generated because
// every state animation must key the same set of properties (Rive keeps the
// last applied value of anything a state does not key) and the state machine
// needs a transition into every state.
//
// View model "Mascot":
//   state          enum MascotState
//   stateChanged   trigger: play the enter clip for the new state
//   reducedMotion  boolean: static pose per state
//   boop           trigger: squash and squint
//   gaze           enum MascotGaze: auto (wander), centre, left, right, up
//
// Known differences from the TS renderer: Rive squashes the body by scaling
// about the ground line (nearest sampling drops or repeats a row wherever the
// scale lands) where the TS renderer cuts at BODY_CUT_Y; a boop replaces the
// channels it keys instead of adding to them; a wandering look finishes its
// hold before a host gaze takes over.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BLINK_CLIPS,
  BLINK_WAITS,
  BOOP,
  ENTER,
  FPS,
  GAZE_OFFSET,
  GAZE_STATES,
  GAZE_WANDER,
  GAZE_WANDER_STATES,
  LOOPS,
  RIG_STATES,
  enterFrames,
  fxEnterTracks,
  fxLoopFrames,
  fxTracks,
  restValue
} from "../../../../apps/web/src/mascot/rig/motion.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, "../buddy");
const art = JSON.parse(readFileSync(join(OUT, "art.json"), "utf8"));

export const STATES = [...RIG_STATES];
const GAZES = ["auto", "centre", "left", "right", "up"];
const ROOT = { x: art.centreX, y: art.baselineY }; // rig origin: body centre on the ground line

// --- ids and markup ------------------------------------------------------------
let next = 1;
const id = () => `0:${next++}`;

function el(tag, attrs = {}, children = []) {
  return { tag, attrs, children: children.filter(Boolean) };
}

function fmt(v) {
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(Number(v.toFixed(6)));
  return String(v);
}

function render(node, depth = 0) {
  const pad = "    ".repeat(depth);
  const attrs = Object.entries(node.attrs)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => ` ${k}="${fmt(v)}"`)
    .join("");
  if (!node.children.length) return `${pad}<${node.tag}${attrs}/>`;
  return [`${pad}<${node.tag}${attrs}>`, ...node.children.map((c) => render(c, depth + 1)), `${pad}</${node.tag}>`].join("\n");
}

// --- assets ----------------------------------------------------------------------
const assets = {};
for (const [name, part] of Object.entries(art.parts)) assets[name] = { id: id(), ...part };
const assetEls = Object.entries(assets).map(([name, a]) => el("ImageAsset", { file: a.file, samplerFilter: 1, name, id: a.id }));

// --- view model ------------------------------------------------------------------
const stateEnum = { id: id(), values: Object.fromEntries(STATES.map((s) => [s, id()])) };
const gazeEnum = { id: id(), values: Object.fromEntries(GAZES.map((g) => [g, id()])) };
const vmId = id();
const vmInstanceId = id();
const prop = { state: id(), stateChanged: id(), reducedMotion: id(), boop: id(), gaze: id() };
const title = (s) => s[0].toUpperCase() + s.slice(1);

const enumEls = [
  el("DataEnumCustom", { name: "MascotState", id: stateEnum.id }, STATES.map((s) => el("DataEnumValue", { key: s, value: title(s), id: stateEnum.values[s] }))),
  el("DataEnumCustom", { name: "MascotGaze", id: gazeEnum.id }, GAZES.map((g) => el("DataEnumValue", { key: g, value: title(g), id: gazeEnum.values[g] })))
];
const vmEl = el("ViewModel", { defaultInstanceId: vmInstanceId, name: "Mascot", id: vmId }, [
  el("ViewModelPropertyEnumCustom", { enumId: stateEnum.id, name: "state", id: prop.state }),
  el("ViewModelPropertyTrigger", { name: "stateChanged", id: prop.stateChanged }),
  el("ViewModelPropertyBoolean", { name: "reducedMotion", id: prop.reducedMotion }),
  el("ViewModelPropertyTrigger", { name: "boop", id: prop.boop }),
  el("ViewModelPropertyEnumCustom", { enumId: gazeEnum.id, name: "gaze", id: prop.gaze }),
  el("ViewModelInstance", { exports: "true", name: "Default", id: vmInstanceId }, [
    el("ViewModelInstanceEnum", { propertyValue: stateEnum.values.idle, viewModelPropertyId: prop.state }),
    el("ViewModelInstanceTrigger", { viewModelPropertyId: prop.stateChanged }),
    el("ViewModelInstanceBoolean", { propertyValue: "false", viewModelPropertyId: prop.reducedMotion }),
    el("ViewModelInstanceTrigger", { viewModelPropertyId: prop.boop }),
    el("ViewModelInstanceEnum", { propertyValue: gazeEnum.values.auto, viewModelPropertyId: prop.gaze })
  ])
]);

function fired(propId) {
  return el("TransitionViewModelCondition", {}, [
    el("TransitionPropertyViewModelComparator", {}, [
      el("BindablePropertyTrigger", {}, [el("DataBindContext", { sourcePathIds: `${vmId}-${propId}`, propertyKey: 686 })])
    ]),
    el("TransitionValueTriggerComparator", {})
  ]);
}

function enumIs(propId, valueId, op = "equal") {
  return el("TransitionViewModelCondition", { opValue: op }, [
    el("TransitionPropertyViewModelComparator", {}, [
      el("BindablePropertyEnum", {}, [el("DataBindContext", { sourcePathIds: `${vmId}-${propId}`, propertyKey: 637 })])
    ]),
    el("TransitionValueEnumComparator", { value: valueId })
  ]);
}
const stateIs = (key, op = "equal") => enumIs(prop.state, stateEnum.values[key], op);
const gazeIs = (g) => enumIs(prop.gaze, gazeEnum.values[g]);

function reducedMotionIs(value) {
  return el("TransitionViewModelCondition", { opValue: "equal" }, [
    el("TransitionPropertyViewModelComparator", {}, [
      el("BindablePropertyBoolean", {}, [el("DataBindContext", { sourcePathIds: `${vmId}-${prop.reducedMotion}`, propertyKey: 634 })])
    ]),
    el("TransitionValueBooleanComparator", { value: value ? "true" : "false" })
  ]);
}

// --- scene graph -----------------------------------------------------------------
// Each node records its absolute position so images can be placed in 64-grid
// coordinates. Images use origin 0,0 so x/y is their top-left pixel.
const nodes = {};
function node(name, abs, children, tag = "Node", extra = {}) {
  const nid = id();
  nodes[name] = { id: nid, abs };
  return { name, nid, abs, tag, extra, children };
}
function image(partName, parentAbs) {
  const a = assets[partName];
  const iid = id();
  return {
    iid,
    el: el("Image", { x: a.x - parentAbs.x, y: a.y - parentAbs.y, originX: 0, originY: 0, assetId: a.id, name: partName, id: iid })
  };
}
function toEl(n, parentAbs) {
  const attrs = { x: n.abs.x - parentAbs.x, y: n.abs.y - parentAbs.y, name: n.name, id: n.nid, ...n.extra };
  return el(n.tag, attrs, n.children.map((c) => (c.tag ? toEl(c, n.abs) : c.el)));
}

const statePart = (key, slot) => art.states[key][slot];

// A Solo shows one child at a time; "none" is an empty node for states
// without that part.
const solos = {};
function soloFor(slot, abs) {
  const names = [...new Set(STATES.map((k) => statePart(k, slot)).filter(Boolean))];
  const children = names.map((n) => image(n, abs));
  const noneId = id();
  const byPart = Object.fromEntries(names.map((n, i) => [n, children[i].iid]));
  const solo = { id: id(), byPart, noneId };
  solos[slot] = solo;
  const first = statePart("idle", slot);
  return {
    name: `${slot}Solo`,
    nid: solo.id,
    abs,
    tag: "Solo",
    extra: { activeComponentId: first ? byPart[first] : noneId },
    children: [...children, { el: el("Node", { name: `${slot}None`, id: noneId }) }]
  };
}
const soloKey = (slot, key) => {
  const part = statePart(key, slot);
  return part ? solos[slot].byPart[part] : solos[slot].noneId;
};

// Eyes: the state picks an eye shape; shapes that blink hold their own
// open/half/line frames in a nested Solo the blink and boop layers switch.
const blinkSolos = {};
function eyesSolo(abs) {
  const children = [];
  const byPart = {};
  for (const k of STATES) {
    const s = art.states[k];
    if (byPart[s.eyes]) continue;
    if (s.blink) {
      const open = image(s.eyes, abs);
      const half = image(s.blink.half, abs);
      const line = image(s.blink.line, abs);
      const soloId = id();
      const wrapId = id();
      blinkSolos[k] = { id: soloId, open: open.iid, half: half.iid, line: line.iid };
      byPart[s.eyes] = wrapId;
      children.push({
        el: el("Node", { name: `eyes_${k}`, id: wrapId }, [
          el("Solo", { name: `blink_${k}`, activeComponentId: open.iid, id: soloId }, [open.el, half.el, line.el])
        ])
      });
    } else {
      const img = image(s.eyes, abs);
      byPart[s.eyes] = img.iid;
      children.push(img);
    }
  }
  const solo = { id: id(), byPart, noneId: id() };
  solos.eyes = solo;
  return {
    name: "eyesSolo",
    nid: solo.id,
    abs,
    tag: "Solo",
    extra: { activeComponentId: byPart[art.states.idle.eyes] },
    children: [...children, { el: el("Node", { name: "eyesNone", id: solo.noneId }) }]
  };
}

// Effects: one node of pieces per state; each piece's opacity is keyed.
const fxPieceIds = {}; // state -> [image ids]
const fxNodeIds = {}; // state -> node id
function fxSolo(abs) {
  const children = [];
  for (const k of STATES) {
    const pieces = art.states[k].fx;
    if (!pieces.length) continue;
    const imgs = pieces.map((p) => image(p, abs));
    fxPieceIds[k] = imgs.map((i) => i.iid);
    fxNodeIds[k] = id();
    children.push({ el: el("Node", { name: `fx_${k}`, id: fxNodeIds[k] }, imgs.map((i) => i.el)) });
  }
  const noneId = id();
  const soloId = id();
  solos.fx = { id: soloId, noneId };
  return {
    name: "fxSolo",
    nid: soloId,
    abs,
    tag: "Solo",
    extra: { activeComponentId: fxNodeIds.idle ?? noneId },
    children: [...children, { el: el("Node", { name: "fxNone", id: noneId }) }]
  };
}
const fxSoloKey = (key) => fxNodeIds[key] ?? solos.fx.noneId;

// Typing key lights: two images whose opacity the state layer keys.
const keyImages = (() => {
  const k = STATES.find((s) => art.states[s].keys);
  return k ? { l: image(art.states[k].keys.l, ROOT), r: image(art.states[k].keys.r, ROOT) } : null;
})();

const scene = [
  node("fx", ROOT, [fxSolo(ROOT)]),
  node("rig", ROOT, [
    node("face", ROOT, [node("look", ROOT, [node("wander", ROOT, [eyesSolo(ROOT)])])]),
    node("handR", ROOT, [soloFor("handR", ROOT)]),
    node("handL", ROOT, [soloFor("handL", ROOT)]),
    keyImages ? node("keys", ROOT, [keyImages.l, keyImages.r]) : null,
    node("body", ROOT, [soloFor("body", ROOT)])
  ].filter(Boolean))
];

// --- animation helpers ---------------------------------------------------------------
function keyed(objId, property, kind, keys) {
  const tag = kind === "id" ? "KeyFrameId" : "KeyFrameDouble";
  return el("KeyedObject", { objectId: objId }, [
    el("KeyedProperty", { property }, keys.map(([frame, value]) => el(tag, { frame, value, interpolationType: "hold" })))
  ]);
}

const animations = [];
function animation(name, duration, loop, tracks) {
  const aid = id();
  animations.push(el("LinearAnimation", { fps: FPS, duration, loopValue: loop, name, id: aid }, tracks));
  return aid;
}

// Body height above the ground line, per body part, for squash -> scaleY.
const bodyHeight = (key) => ROOT.y - (art.parts[statePart(key, "body")].y + 1);

// Channel -> [node, property, map(value, state)]. The state layer keys all of these.
const CHANNELS = [
  ["body.squash", "body", "scaleY", (v, k) => (bodyHeight(k) + v) / bodyHeight(k)],
  ["face.x", "face", "x", (v) => v],
  ["face.y", "face", "y", (v) => v],
  ["handL.x", "handL", "x", (v) => v],
  ["handL.y", "handL", "y", (v) => v],
  ["handR.x", "handR", "x", (v) => v],
  ["handR.y", "handR", "y", (v) => v],
  ["rig.x", "rig", "x", (v) => ROOT.x + v],
  ["rig.y", "rig", "y", (v) => ROOT.y + v],
  ["fx.x", "fx", "x", (v) => ROOT.x + v],
  ["fx.y", "fx", "y", (v) => ROOT.y + v]
];

/** Tracks for a state-layer animation: part swaps at frame 0 plus every channel. */
function stateTracks(key, tracks = {}) {
  const out = ["body", "handL", "handR", "eyes"].map((slot) => keyed(solos[slot].id, "activeComponentId", "id", [[0, soloKey(slot, key)]]));
  for (const [channel, nodeName, property, map] of CHANNELS) {
    const keys = tracks[channel] ?? [[0, restValue(channel)]];
    out.push(keyed(nodes[nodeName].id, property, "double", keys.map(([f, v]) => [f, map(v, key)])));
  }
  if (keyImages) {
    for (const side of ["l", "r"]) {
      const keys = art.states[key].keys ? (tracks[`keys.${side}`] ?? [[0, 1]]) : [[0, 0]];
      out.push(keyed(keyImages[side].iid, "opacity", "double", keys));
    }
  }
  return out;
}

/** Tracks for an fx-layer animation: the state's piece node plus each piece's opacity. */
function fxLayerTracks(key, pieceTracks) {
  const out = [keyed(solos.fx.id, "activeComponentId", "id", [[0, fxSoloKey(key)]])];
  (fxPieceIds[key] ?? []).forEach((iid, i) => out.push(keyed(iid, "opacity", "double", pieceTracks[`fx.${i}`] ?? [[0, 1]])));
  return out;
}

// --- state machine ------------------------------------------------------------------
const smId = id();
const layers = [];
const exitAt100 = { enableExitTime: "true", exitTimeIsPercetange: "true", exitTime: 100 };

/**
 * A layer with enter/loop/still per state, like the state layer: AnyState
 * plays enter_<state> on stateChanged (an enum condition alone would re-fire
 * from loop_<state> every frame) and still_<state> with reduced motion; a
 * transition to the state already showing does not fire again.
 */
function perStateLayer(name, anims) {
  const st = Object.fromEntries(STATES.map((k) => [k, { enter: id(), loop: id(), still: id() }]));
  const anyTransitions = STATES.flatMap((k) => [
    el("StateTransition", { stateToId: st[k].enter }, [fired(prop.stateChanged), stateIs(k), reducedMotionIs(false)]),
    el("StateTransition", { stateToId: st[k].still }, [stateIs(k), reducedMotionIs(true)])
  ]);
  const states = STATES.flatMap((k, i) => {
    const x = 200 + i * 220;
    return [
      el("AnimationState", { x, y: 0, animationId: anims[k].enter, reset: "true", id: st[k].enter }, [el("StateTransition", { stateToId: st[k].loop, ...exitAt100 })]),
      el("AnimationState", { x, y: 160, animationId: anims[k].loop, reset: "true", id: st[k].loop }),
      el("AnimationState", { x, y: 320, animationId: anims[k].still, id: st[k].still }, [el("StateTransition", { stateToId: st[k].loop }, [reducedMotionIs(false)])])
    ];
  });
  layers.push(
    el("StateMachineLayer", { name, id: id() }, [
      el("AnyState", { x: 0, y: -160 }, anyTransitions),
      el("ExitState", { x: 220, y: -160 }),
      el("EntryState", { x: 0, y: 0 }, STATES.map((k) => el("StateTransition", { stateToId: st[k].loop }, [stateIs(k)]))),
      ...states
    ])
  );
}

// State layer: body, face, hands, rig, keys.
perStateLayer(
  "state",
  Object.fromEntries(
    STATES.map((k) => {
      const length = enterFrames(LOOPS[k].fx, art.states[k].fx.length);
      return [
        k,
        {
          enter: animation(`enter_${k}`, length, "oneShot", stateTracks(k, ENTER.tracks)),
          loop: animation(`loop_${k}`, LOOPS[k].duration, "loop", stateTracks(k, LOOPS[k].tracks)),
          still: animation(`static_${k}`, 1, "oneShot", stateTracks(k))
        }
      ];
    })
  )
);

// Effects layer: pieces pop in on enter, then run their own loop.
perStateLayer(
  "fx",
  Object.fromEntries(
    STATES.map((k) => {
      const count = art.states[k].fx.length;
      const pattern = LOOPS[k].fx;
      return [
        k,
        {
          enter: animation(`fx_enter_${k}`, enterFrames(pattern, count), "oneShot", fxLayerTracks(k, fxEnterTracks(pattern, art.states[k].fxReveal))),
          loop: animation(`fx_loop_${k}`, fxLoopFrames(pattern, count) || LOOPS[k].duration, "loop", fxLayerTracks(k, fxTracks(pattern, count))),
          still: animation(`fx_static_${k}`, 1, "oneShot", fxLayerTracks(k, {}))
        }
      ];
    })
  )
);

// Blink layer: random waits, single or double blinks; only for eye shapes
// with blink frames, never with reduced motion. Every blink Solo switches
// together; only the one inside the visible eye shape shows.
const eyeFrames = (seq) => Object.values(blinkSolos).map((b) => keyed(b.id, "activeComponentId", "id", seq.map(([f, which]) => [f, b[which]])));
{
  const noBlink = STATES.filter((k) => !art.states[k].blink);
  const allowed = () => [...noBlink.map((k) => stateIs(k, "notEqual")), reducedMotionIs(false)];
  const waits = BLINK_WAITS.map(([frames], i) => ({ sid: id(), aid: animation(`blink_wait_${i}`, frames, "oneShot", eyeFrames([[0, "open"]])) }));
  const clips = BLINK_CLIPS.map((c, i) => ({ sid: id(), weight: c.weight, aid: animation(i ? "blink_double" : "blink", c.duration, "oneShot", eyeFrames(c.eyes)) }));
  const afterWait = clips.map((c) => el("StateTransition", { stateToId: c.sid, ...exitAt100, randomWeight: c.weight }, allowed()));
  const backToWait = waits.map((w, i) => el("StateTransition", { stateToId: w.sid, ...exitAt100, randomWeight: BLINK_WAITS[i][1] }));
  layers.push(
    el("StateMachineLayer", { name: "blink", id: id() }, [
      el("AnyState", { x: 0, y: -160 }),
      el("ExitState", { x: 220, y: -160 }),
      el("EntryState", { x: 0, y: 0 }, [el("StateTransition", { stateToId: waits[1].sid })]),
      ...waits.map((w, i) => el("AnimationState", { x: 200 + i * 220, y: 0, animationId: w.aid, random: "true", reset: "true", id: w.sid }, afterWait)),
      ...clips.map((c, i) => el("AnimationState", { x: 200 + i * 220, y: 200, animationId: c.aid, random: "true", reset: "true", id: c.sid }, backToWait))
    ])
  );
}

// Host gaze layer: keys the look node. Conditions are exclusive so AnyState
// never bounces between two looks.
{
  const looks = Object.fromEntries(
    Object.entries(GAZE_OFFSET).map(([g, [x, y]]) => [
      g,
      { sid: id(), aid: animation(`look_${g}`, 1, "oneShot", [keyed(nodes.look.id, "x", "double", [[0, x]]), keyed(nodes.look.id, "y", "double", [[0, y]])]) }
    ])
  );
  const any = [];
  for (const g of Object.keys(GAZE_OFFSET)) {
    for (const k of GAZE_STATES) any.push(el("StateTransition", { stateToId: looks[g].sid }, [gazeIs(g), stateIs(k), reducedMotionIs(false)]));
  }
  any.push(el("StateTransition", { stateToId: looks.centre.sid }, [gazeIs("auto")]));
  any.push(el("StateTransition", { stateToId: looks.centre.sid }, [reducedMotionIs(true)]));
  for (const k of STATES.filter((s) => !GAZE_STATES.includes(s))) any.push(el("StateTransition", { stateToId: looks.centre.sid }, [stateIs(k)]));
  layers.push(
    el("StateMachineLayer", { name: "gaze", id: id() }, [
      el("AnyState", { x: 0, y: -160 }, any),
      el("ExitState", { x: 220, y: -160 }),
      el("EntryState", { x: 0, y: 0 }, [el("StateTransition", { stateToId: looks.centre.sid })]),
      ...Object.values(looks).map((l, i) => el("AnimationState", { x: 200 + i * 220, y: 0, animationId: l.aid, id: l.sid }))
    ])
  );
}

// Wander layer: with gaze "auto", idle and waiting eyes glance around now and
// then. Keys the wander node, inside look.
{
  const wanderKeys = (x, y) => [keyed(nodes.wander.id, "x", "double", [[0, x]]), keyed(nodes.wander.id, "y", "double", [[0, y]])];
  const [c0, c1] = GAZE_WANDER.centre;
  const [l0, l1] = GAZE_WANDER.look;
  const centres = [c0, Math.round((c0 + c1) / 2), c1].map((frames, i) => ({ sid: id(), aid: animation(`wander_centre_${i}`, frames, "oneShot", wanderKeys(0, 0)) }));
  const targetWeights = {};
  for (const g of GAZE_WANDER.targets) targetWeights[g] = (targetWeights[g] ?? 0) + 1;
  const lookLength = Math.round((l0 + l1) / 2);
  const looks = Object.entries(targetWeights).map(([g, weight]) => ({
    sid: id(),
    weight,
    aid: animation(`wander_${g}`, lookLength, "oneShot", wanderKeys(...GAZE_OFFSET[g]))
  }));
  const fromCentre = [
    ...looks.flatMap((l) =>
      GAZE_WANDER_STATES.map((k) => el("StateTransition", { stateToId: l.sid, ...exitAt100, randomWeight: l.weight }, [gazeIs("auto"), stateIs(k), reducedMotionIs(false)]))
    ),
    el("StateTransition", { stateToId: centres[1].sid, ...exitAt100, randomWeight: 1 })
  ];
  const backToCentre = centres.map((c) => el("StateTransition", { stateToId: c.sid, ...exitAt100, randomWeight: 1 }));
  layers.push(
    el("StateMachineLayer", { name: "wander", id: id() }, [
      el("AnyState", { x: 0, y: -160 }),
      el("ExitState", { x: 220, y: -160 }),
      el("EntryState", { x: 0, y: 0 }, [el("StateTransition", { stateToId: centres[0].sid })]),
      ...centres.map((c, i) => el("AnimationState", { x: 200 + i * 220, y: 0, animationId: c.aid, random: "true", reset: "true", id: c.sid }, fromCentre)),
      ...looks.map((l, i) => el("AnimationState", { x: 200 + i * 220, y: 200, animationId: l.aid, random: "true", reset: "true", id: l.sid }, backToCentre))
    ])
  );
}

// Boop layer, last so it wins: a squash and squint on the boop trigger, then
// a rest state that keys nothing, so the other layers' values apply again.
// Two boop states take turns so a second boop restarts the squash (a
// transition to the state already playing would not fire).
{
  const tracks = () => {
    const out = [];
    for (const [channel, nodeName, property, map] of CHANNELS) {
      const keys = BOOP.tracks[channel];
      if (keys) out.push(keyed(nodes[nodeName].id, property, "double", keys.map(([f, v]) => [f, map(v, "idle")])));
    }
    return [...out, ...eyeFrames(BOOP.eyes)];
  };
  const rest = { sid: id(), aid: animation("boop_rest", 1, "oneShot", []) };
  const a = { sid: id(), aid: animation("boop_a", BOOP.duration, "oneShot", tracks()) };
  const b = { sid: id(), aid: animation("boop_b", BOOP.duration, "oneShot", tracks()) };
  const press = (to) => el("StateTransition", { stateToId: to.sid }, [fired(prop.boop), reducedMotionIs(false)]);
  const settle = el("StateTransition", { stateToId: rest.sid, ...exitAt100 });
  layers.push(
    el("StateMachineLayer", { name: "boop", id: id() }, [
      el("AnyState", { x: 0, y: -160 }),
      el("ExitState", { x: 220, y: -160 }),
      el("EntryState", { x: 0, y: 0 }, [el("StateTransition", { stateToId: rest.sid })]),
      el("AnimationState", { x: 200, y: 0, animationId: rest.aid, id: rest.sid }, [press(a)]),
      el("AnimationState", { x: 200, y: 200, animationId: a.aid, reset: "true", id: a.sid }, [press(b), settle]),
      el("AnimationState", { x: 420, y: 200, animationId: b.aid, reset: "true", id: b.sid }, [press(a), settle])
    ])
  );
}

// --- assemble --------------------------------------------------------------------------
const artboard = el(
  "Artboard",
  {
    width: art.grid,
    height: art.grid,
    clip: "true",
    viewModelId: vmId,
    viewModelInstanceId: vmInstanceId,
    defaultStateMachineId: smId,
    name: "Buddy",
    id: id()
  },
  [el("StateMachine", { name: "Buddy", id: smId }, layers), ...scene.map((n) => toEl(n, { x: 0, y: 0 })), ...animations]
);

const doc = el("Rive", { version: 1, kind: "fragment" }, [artboard, ...enumEls, vmEl, ...assetEls]);
const header = "<!-- Generated by design/mascot/rive/tools/build-rml.mjs from art.json and apps/web/src/mascot/rig/motion.ts. Do not edit by hand. -->\n";
writeFileSync(join(OUT, "buddy.rml"), header + render(doc) + "\n");
console.log(`buddy.rml: ${next - 1} ids, ${animations.length} animations, ${Object.keys(assets).length} images, ${layers.length} layers`);
