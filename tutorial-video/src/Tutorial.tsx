import { AbsoluteFill, Audio, Img, Loop, OffthreadVideo, Sequence, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import "@fontsource/barlow/500.css";
import "@fontsource/barlow-condensed/700.css";
import "@fontsource/ibm-plex-mono/600.css";
import { SCENES, type Scene, type Visual } from "./script";

export type TutorialProps = { durations: number[] };

const C = { ink: "#14202B", bg: "#0E1419", accent: "#1B5FD1", tape: "#F4C20D", white: "#FFFFFF", soft: "#ECEFF2" };
const CHAPTERS = Array.from(new Set(SCENES.map((s) => s.chapter)));

const VisualLayer: React.FC<{ v: Visual; dur: number }> = ({ v, dur }) => {
  const f = useCurrentFrame();
  const fade = interpolate(f, [0, 12, dur - 12, dur], [0, 1, 1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  if (v.kind === "video") {
    return (
      <AbsoluteFill style={{ opacity: fade, background: C.bg }}>
        {/* Clips are 8 s; play a little slower and loop so they cover longer narration. */}
        <Loop durationInFrames={300}>
          <OffthreadVideo src={staticFile(v.src)} muted playbackRate={0.8} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
        </Loop>
      </AbsoluteFill>
    );
  }
  const zoom = interpolate(f, [0, dur], [1.04, 1.12]);
  const contain = v.fit === "contain";
  if (contain) {
    return (
      <AbsoluteFill style={{ opacity: fade, background: C.soft }}>
        <div style={{ position: "absolute", left: 760, right: 60, top: 60, bottom: 100, display: "flex", alignItems: "center", justifyContent: "center" }}>
          <Img src={staticFile(v.src)} style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain", transform: `scale(${zoom * 0.95})`, borderRadius: 12, boxShadow: "0 10px 40px rgba(0,0,0,.18)" }} />
        </div>
      </AbsoluteFill>
    );
  }
  return (
    <AbsoluteFill style={{ opacity: fade, background: C.bg }}>
      <Img src={staticFile(v.src)} style={{ width: "100%", height: "100%", objectFit: "cover", transform: `scale(${zoom})` }} />
    </AbsoluteFill>
  );
};

const Panel: React.FC<{ s: Scene; index: number; dur: number }> = ({ s, index, dur }) => {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = spring({ frame: f, fps, config: { damping: 18 } });
  const out = interpolate(f, [dur - 10, dur], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  return (
    <div style={{ position: "absolute", left: 70, top: 90, width: 640, opacity: out, transform: `translateX(${(1 - enter) * -60}px)` }}>
      <div style={{ background: "rgba(14,20,25,.86)", borderRadius: 16, padding: "34px 38px", borderTop: `6px solid ${C.accent}` }}>
        <div style={{ fontFamily: "IBM Plex Mono", fontSize: 22, letterSpacing: 3, color: C.tape, textTransform: "uppercase" }}>
          Step {index + 1} · {s.chapter}
        </div>
        <div style={{ fontFamily: "Barlow Condensed", fontWeight: 700, fontSize: 66, lineHeight: 1.02, color: C.white, marginTop: 12 }}>{s.title}</div>
        <div style={{ marginTop: 22, display: "flex", flexDirection: "column", gap: 14 }}>
          {s.bullets.map((b, i) => {
            const at = Math.round(dur * (0.15 + i * 0.22));
            const o = interpolate(f, [at, at + 10], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
            return (
              <div key={b} style={{ opacity: o, display: "flex", gap: 16, alignItems: "baseline", fontFamily: "Barlow", fontWeight: 500, fontSize: 34, color: C.white }}>
                <span style={{ fontFamily: "IBM Plex Mono", color: C.tape, fontSize: 28 }}>{i + 1}</span>
                <span>{b}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

const ProgressBar: React.FC<{ chapter: string }> = ({ chapter }) => (
  <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 64, background: "rgba(14,20,25,.9)", display: "flex", alignItems: "center", gap: 10, padding: "0 40px" }}>
    {CHAPTERS.map((c) => (
      <div key={c} style={{ flex: 1, fontFamily: "IBM Plex Mono", fontSize: 18, letterSpacing: 1.5, textTransform: "uppercase", textAlign: "center", color: c === chapter ? C.white : "rgba(255,255,255,.45)", borderTop: `4px solid ${c === chapter ? C.accent : "rgba(255,255,255,.18)"}`, paddingTop: 8 }}>
        {c}
      </div>
    ))}
  </div>
);

export const Tutorial: React.FC<TutorialProps> = ({ durations }) => {
  let start = 0;
  return (
    <AbsoluteFill style={{ background: C.bg }}>
      {SCENES.map((s, i) => {
        const dur = durations[i] ?? 150;
        const from = start;
        start += dur;
        const per = Math.ceil(dur / s.visuals.length);
        return (
          <Sequence key={s.id} from={from} durationInFrames={dur} name={s.title}>
            {s.visuals.map((v, k) => (
              <Sequence key={v.src} from={k * per} durationInFrames={Math.min(per + 12, dur - k * per)}>
                <VisualLayer v={v} dur={Math.min(per + 12, dur - k * per)} />
              </Sequence>
            ))}
            <Panel s={s} index={i} dur={dur} />
            <ProgressBar chapter={s.chapter} />
            <Audio src={staticFile(`audio/${s.id}.mp3`)} />
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};
