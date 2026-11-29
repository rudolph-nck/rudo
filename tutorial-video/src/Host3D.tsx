import React from "react";
import { Img, staticFile, useVideoConfig, interpolate } from "remotion";
import { useAudioData, visualizeAudio } from "@remotion/media-utils";

// The host is a cut-out 3D character (built from the user's avatar). Each standing
// pose has a mouth-closed and a mouth-open image; the open one is faded in over the
// mouth area only, following the narration's loudness. Walking alternates two stride
// images while the character slides between marks.

export type Move = [frame: number, x: number, pose: string];

const IMG_W = 688, IMG_H = 1024;
const SHOW_H = 610; // on-screen height in px
const SC = SHOW_H / IMG_H;
const SPEED = 9; // px per frame while walking
const FLOOR = 1050; // y of the feet

// mouth centre and radius in image pixels for each pose (measured from the open/closed pair)
export const MOUTHS: Record<string, { x: number; y: number; r: number }> = {
  base: { x: 340, y: 199, r: 40 },
  point: { x: 253, y: 190, r: 40 },
  tape: { x: 343, y: 200, r: 40 },
  level: { x: 343, y: 199, r: 40 },
  think: { x: 327, y: 196, r: 38 },
  thumbs: { x: 343, y: 200, r: 40 },
};

type Seg = { from: number; to: number; x0: number; x1: number; pose: string };

const plan = (moves: Move[], startX: number) => {
  const segs: Seg[] = [];
  let x = startX;
  moves.forEach(([f, tx, pose]) => {
    const dur = Math.round(Math.abs(tx - x) / SPEED);
    segs.push({ from: f, to: f + dur, x0: x, x1: tx, pose });
    x = tx;
  });
  return segs;
};

export const endX = (moves: Move[]) => moves[moves.length - 1][1];

export const Host3D: React.FC<{ f: number; moves: Move[]; startX: number; audio: string }> = ({ f, moves, startX, audio }) => {
  const { fps } = useVideoConfig();
  const data = useAudioData(staticFile(audio));
  const segs = plan(moves, startX);
  let seg = segs[0];
  for (const s of segs) if (f >= s.from) seg = s;
  const walking = f < seg.to && seg.x1 !== seg.x0;
  const x = walking ? interpolate(f, [seg.from, seg.to], [seg.x0, seg.x1]) : f < seg.from ? seg.x0 : seg.x1;
  const dir = seg.x1 >= seg.x0 ? 1 : -1;

  let open = 0;
  if (data && !walking) {
    const v = visualizeAudio({ fps, frame: f, audioData: data, numberOfSamples: 32, smoothing: true });
    const e = v.slice(0, 12).reduce((a, b) => a + b, 0) / 12;
    open = Math.min(1, Math.max(0, (Math.sqrt(e) - 0.06) * 4.5));
  }

  const w = IMG_W * SC, h = IMG_H * SC;
  const left = x - w / 2, top = FLOOR - h;

  if (walking) {
    const stride = Math.floor(f / 7) % 2;
    const bob = Math.abs(Math.sin((f / 7) * Math.PI)) * 7;
    return (
      <div style={{ position: "absolute", left, top: top - bob, width: w, height: h, transform: `scaleX(${dir})` }}>
        <Shadow w={w} />
        <Img src={staticFile(`host2/c_${stride ? "walk2" : "walk"}.png`)} style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} />
      </div>
    );
  }
  const pose = seg.pose;
  const m = MOUTHS[pose];
  const sway = Math.sin(f / 26) * 0.8;
  const breathe = 1 + Math.sin(f / 20) * 0.004;
  const id = `mm-${pose}`;
  return (
    <div style={{ position: "absolute", left, top, width: w, height: h, transform: `rotate(${sway}deg) scaleY(${breathe})`, transformOrigin: "50% 100%" }}>
      <Shadow w={w} />
      <Img src={staticFile(`host2/c_${pose}.png`)} style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} />
      {m ? (
        <svg viewBox={`0 0 ${IMG_W} ${IMG_H}`} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", opacity: open }}>
          <defs>
            <radialGradient id={`${id}-g`}>
              <stop offset="55%" stopColor="#fff" stopOpacity={1} />
              <stop offset="100%" stopColor="#fff" stopOpacity={0} />
            </radialGradient>
            <mask id={`${id}-m`} maskUnits="userSpaceOnUse" x={0} y={0} width={IMG_W} height={IMG_H}>
              <ellipse cx={m.x} cy={m.y} rx={m.r * 1.25} ry={m.r} fill={`url(#${id}-g)`} />
            </mask>
          </defs>
          <image href={staticFile(`host2/c_${pose}_talk.png`)} x={0} y={0} width={IMG_W} height={IMG_H} mask={`url(#${id}-m)`} />
        </svg>
      ) : null}
    </div>
  );
};

const Shadow: React.FC<{ w: number }> = ({ w }) => (
  <div style={{ position: "absolute", bottom: -8, left: w * 0.2, width: w * 0.6, height: 24, borderRadius: "50%", background: "rgba(0,0,0,.12)" }} />
);
