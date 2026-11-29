import { Composition, staticFile } from "remotion";
import { getAudioDurationInSeconds } from "@remotion/media-utils";
import { Tutorial, type TutorialProps } from "./Tutorial";
import { SCENES } from "./script";
import { Plan, type PlanProps } from "./Plan";
import { PLAN } from "./planScript";

const FPS = 30;
const PAD = 1.2; // seconds of breathing room after each narration line

export const Root: React.FC = () => (
  <>
  <Composition
    id="Tutorial"
    component={Tutorial}
    width={1920}
    height={1080}
    fps={FPS}
    durationInFrames={FPS * 60}
    defaultProps={{ durations: [] } as TutorialProps}
    calculateMetadata={async () => {
      const durations = await Promise.all(
        SCENES.map(async (s) => {
          const secs = await getAudioDurationInSeconds(staticFile(`audio/${s.id}.mp3`));
          return Math.ceil((secs + PAD) * FPS);
        })
      );
      return { durationInFrames: durations.reduce((a, b) => a + b, 0), props: { durations } };
    }}
  />
  <Composition
    id="Plan"
    component={Plan}
    width={1920}
    height={1080}
    fps={FPS}
    durationInFrames={FPS * 60}
    defaultProps={{ durations: [] } as PlanProps}
    calculateMetadata={async () => {
      const durations = await Promise.all(
        PLAN.map(async (s) => {
          const secs = await getAudioDurationInSeconds(staticFile(`plan/audio/${s.id}.mp3`));
          return Math.ceil((secs + PAD) * FPS);
        })
      );
      return { durationInFrames: durations.reduce((a, b) => a + b, 0), props: { durations } };
    }}
  />
  </>
);
