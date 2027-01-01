import { loop } from './BodyPose.js';

/**
 * Hand-made motions for `BodyPose`: each fills a pose for a moment in time.
 * Directions are for the left side; the right is mirrored.
 */

const TAU = Math.PI * 2;
const mirror = (v, side) => { if (side) v.x = -v.x; return v; };

// Front crawl: reach ahead, catch, pull under the chest, push to the hip, and
// bring the arm back over the water with a high elbow.
const CRAWL_UPPER = [[0, .22, .95, .12], [.15, .25, .93, .28], [.3, .5, .62, .6], [.42, .6, -.1, .75], [.55, .35, -.85, .15], [.66, .65, -.55, -.55], [.8, .75, .2, -.62], [.92, .4, .85, -.15]];
const CRAWL_LOWER = [[0, .05, 1, .1], [.15, .05, .97, .25], [.3, .05, -.15, 1], [.42, -.25, -.55, .8], [.55, .1, -.98, .15], [.66, .15, -.75, .3], [.8, .25, .55, .55], [.92, .1, .9, .35]];

/** @param {number} t strokes, 1 per full cycle of both arms */
export function crawl(pose, t) {
  for (let i = 0; i < 2; i++) {
    const p = t + i * 0.5;
    mirror(loop(CRAWL_UPPER, p, pose.arms[i].upper), i);
    mirror(loop(CRAWL_LOWER, p, pose.arms[i].lower), i);
    pose.arms[i].end = 0;
    flutter(pose.legs[i], t * 3 + i * 0.5, i, 0.3);
  }
  pose.twist = Math.sin(t * TAU) * 0.22;
  pose.lean = -0.12;
  pose.tilt = 0;
  pose.nod = -0.5; // look where we're going
  return pose;
}

/** How far the body rolls about its long axis in the crawl. */
export const crawlRoll = (t) => Math.sin(t * TAU + 0.35) * 0.42;

function flutter(leg, t, side, reach) {
  const a = Math.sin(t * TAU) * reach;
  const knee = Math.max(0, Math.sin(t * TAU - 1.3)) * 0.55 + 0.08;
  leg.upper.set(0.07, -1, a);
  leg.lower.set(0.03, -Math.cos(knee - a), -Math.sin(knee - a));
  mirror(leg.upper, side);
  mirror(leg.lower, side);
  leg.end = 0.75;
}

/** Keeping the head above water: hands scull, legs cycle. */
export function tread(pose, t) {
  for (let i = 0; i < 2; i++) {
    const s = Math.sin(t * TAU * 0.8 + i * 0.5);
    const c = Math.cos(t * TAU * 0.8 + i * 0.5);
    mirror(pose.arms[i].upper.set(0.8, -0.5 + c * 0.08, 0.3 + s * 0.12), i);
    mirror(pose.arms[i].lower.set(0.35 + s * 0.5, -0.12 + c * 0.14, 0.85), i);
    pose.arms[i].end = 0;
    const k = t * TAU * 0.7 + i * Math.PI;
    mirror(pose.legs[i].upper.set(0.35, -0.85, 0.42 + Math.sin(k) * 0.34), i);
    mirror(pose.legs[i].lower.set(0.05 + Math.cos(k) * 0.22, -1, -0.35 + Math.cos(k) * 0.4), i);
    pose.legs[i].end = 0.4;
  }
  pose.lean = 0.1;
  pose.twist = Math.sin(t * TAU * 0.4) * 0.05;
  pose.tilt = 0;
  pose.nod = -0.1;
  return pose;
}

// Underwater breaststroke: glide long, sweep the arms out and back, kick.
const BREAST_UPPER = [[0, .12, 1, .08], [.3, .14, 1, .08], [.45, .8, .62, .1], [.58, .9, -.25, .25], [.7, .6, -.75, .35], [.85, .25, .45, .7]];
const BREAST_LOWER = [[0, -.05, 1, .08], [.3, -.02, 1, .08], [.45, .55, .8, .25], [.58, .25, -.2, .9], [.7, -.55, .25, .75], [.85, -.2, .95, .3]];
const KICK_UPPER = [[0, .06, -1, .02], [.5, .06, -1, 0], [.72, .5, -.5, .6], [.84, .6, -.72, .3], [.93, .22, -1, .05]];
const KICK_LOWER = [[0, .02, -1, -.05], [.5, .02, -1, -.05], [.72, .15, -.35, -.95], [.84, .5, -.85, -.1], [.93, .1, -1, -.05]];

export function breaststroke(pose, t) {
  for (let i = 0; i < 2; i++) {
    mirror(loop(BREAST_UPPER, t, pose.arms[i].upper), i);
    mirror(loop(BREAST_LOWER, t, pose.arms[i].lower), i);
    mirror(loop(KICK_UPPER, t, pose.legs[i].upper), i);
    mirror(loop(KICK_LOWER, t, pose.legs[i].lower), i);
    pose.arms[i].end = 0;
    pose.legs[i].end = 0.6;
  }
  pose.lean = -0.1;
  pose.twist = pose.tilt = 0;
  pose.nod = -0.42;
  return pose;
}

/** Riding the jetpack: arms steady the body, legs trail. */
export function hover(pose, t, lean) {
  for (let i = 0; i < 2; i++) {
    const w = Math.sin(t * 3.1 + i * 2.1) * 0.06;
    mirror(pose.arms[i].upper.set(0.62, -0.78 + w, -0.1 - lean * 0.3), i);
    mirror(pose.arms[i].lower.set(0.42 + w, -0.72, 0.5), i);
    mirror(pose.legs[i].upper.set(0.14, -1, (i ? 0.16 : -0.02) + w - lean * 0.25), i);
    mirror(pose.legs[i].lower.set(0.05, -1, (i ? -0.55 : -0.3) - w - lean * 0.35), i);
    pose.arms[i].end = 0;
    pose.legs[i].end = 0.5;
  }
  pose.lean = 0.06;
  pose.twist = pose.tilt = 0;
  pose.nod = -lean * 0.5;
  return pose;
}

/** Falling: arms out for balance, knees ready for the landing. */
export function fall(pose, t) {
  for (let i = 0; i < 2; i++) {
    const s = Math.sin(t * 9 + i * 2.6);
    mirror(pose.arms[i].upper.set(0.95, 0.12 + s * 0.16, 0.05), i);
    mirror(pose.arms[i].lower.set(0.75, 0.42 + s * 0.14, 0.4), i);
    mirror(pose.legs[i].upper.set(0.2, -0.86, i ? 0.5 : 0.12), i);
    mirror(pose.legs[i].lower.set(0.05, -0.95, i ? -0.25 : -0.5), i);
    pose.arms[i].end = 0;
    pose.legs[i].end = 0.35;
  }
  pose.lean = 0.16;
  pose.twist = pose.tilt = 0;
  pose.nod = 0.12;
  return pose;
}
