// Narration and visuals for each chapter of the tub shower tile tutorial.
// Media files live in public/media (downloaded from the Higgsfield jobs and
// rendered from the guide's diagrams); audio files are the narration per scene.

export type Visual = { src: string; kind: "image" | "video"; fit?: "cover" | "contain" };

export type Scene = {
  id: string;
  chapter: string;
  title: string;
  bullets: string[];
  narration: string;
  visuals: Visual[];
};

const img = (src: string, fit: Visual["fit"] = "cover"): Visual => ({ src: `media/${src}`, kind: "image", fit });
const vid = (src: string): Visual => ({ src: `media/${src}`, kind: "video", fit: "cover" });

export const SCENES: Scene[] = [
  {
    id: "s01",
    chapter: "Start",
    title: "Your finished shower",
    bullets: ["12×24 tile, laid horizontally", "Tub rim to ceiling, 1/3 offset", "24 × 12 niche, mitered edges"],
    narration:
      "This is the shower you're building. Large twelve by twenty-four inch white tile with soft gray veining, laid horizontally from the tub to the ceiling, with a horizontal niche that has no metal trim. We'll go one step at a time. Pause whenever you need to, and keep the guide open on your phone for your exact measurements.",
    visuals: [img("finishedA.png", "contain"), img("finishedA2.png", "contain")],
  },
  {
    id: "s02",
    chapter: "Prep",
    title: "Protect the tub, gear up",
    bullets: ["Cover the tub", "Respirator + glasses for cutting", "Cut board and tile outside"],
    narration:
      "First, cover the new tub with cardboard and tape so nothing chips it. Cement board and porcelain both make fine silica dust, so wear a respirator and safety glasses whenever you cut, and do your cutting outside or in the garage.",
    visuals: [img("sb01.png"), img("sb04.png")],
  },
  {
    id: "s03",
    chapter: "Framing",
    title: "Strips over the tub flange",
    bullets: ["Flange sticks out about 1/4\"", "Strip every stud, full height", "Level touches strip and flange"],
    narration:
      "The tub's lip sticks out from the studs about a quarter inch. Screw a thin strip that same thickness to the face of every stud, from just above the tub all the way up. Short strips make the board bend where they stop, and big tile won't sit flat on a bend. Hold your level on each stud: it should touch the strips and the tub lip at the same time.",
    visuals: [img("sb02.png"), img("fig-furring.png", "contain")],
  },
  {
    id: "s04",
    chapter: "Framing",
    title: "Frame the niche",
    bullets: ["Non-load-bearing wall only", "Two flat 2×4 blocks", "Heights from your Niche tab"],
    narration:
      "Your niche spans two stud bays, so the middle stud gets cut out. Only do that on a wall that isn't load-bearing. Screw a flat two by four block across the bottom and another across the top, at the heights the Niche tab gives you. Those heights put the shelf and the top right on grout lines.",
    visuals: [img("sb03.png"), img("fig-niche.png", "contain")],
  },
  {
    id: "s05",
    chapter: "Cement board",
    title: "Cut and hang the board",
    bullets: ["Score 3–4 times, snap, cut the back", "Screws every 8\" into studs", "1/4\" gap above the tub"],
    narration:
      "Cement board cuts like a chocolate bar. Score it along a straight edge three or four times, snap it, then cut the mesh on the back. Screw it to the studs every eight inches, keep the bottom edge a quarter inch above the tub, and cut the pipe holes about a half inch bigger than the pipes.",
    visuals: [img("sb04.png"), img("sb05.png")],
  },
  {
    id: "s06",
    chapter: "Waterproofing",
    title: "Tape seams, then waterproof",
    bullets: ["Mesh tape in thinset on every seam", "Fabric in corners and the niche", "Two coats: pink, then red"],
    narration:
      "Cover every seam and inside corner with mesh tape pressed into a thin layer of thinset. The next day, brush the liquid membrane into the corners, the niche and around the pipes with fabric, then roll two coats over everything. It goes on pink and turns solid red when it's dry. No board should show through anywhere.",
    visuals: [img("sb06.png"), img("sb07.png")],
  },
  {
    id: "s07",
    chapter: "Layout",
    title: "Level line and ledger board",
    bullets: ["Tubs are never perfectly level", "Ledger = temporary shelf", "Bottom row goes in last"],
    narration:
      "Don't start your tile on the tub. Tubs are never perfectly level. Instead, draw a level line a little more than one tile up from the tub's lowest spot, and screw a straight board along it. That ledger is a temporary shelf for your first full row. Later you take it off and fill the strip underneath with cut tiles.",
    visuals: [img("sb08.png"), img("fig-ledger.png", "contain")],
  },
  {
    id: "s08",
    chapter: "Setting tile",
    title: "Mix the thinset",
    bullets: ["Water first, then powder", "Mix slow, 3–5 minutes", "Rest 10 minutes, remix"],
    narration:
      "Pour the water into the bucket first, then add the powder. Mix at low speed for three to five minutes until it looks like smooth peanut butter. Let it rest ten minutes, then mix one more minute. Never add water to thinset that's starting to stiffen. Mix a fresh batch instead.",
    visuals: [img("sb09.png")],
  },
  {
    id: "s09",
    chapter: "Setting tile",
    title: "Comb straight ridges",
    bullets: ["Flat side first, press it in", "Notched side at 45°", "Straight lines, one direction"],
    narration:
      "Press a thin coat onto the wall with the flat side of the trowel. Then comb it with the notched side at about forty five degrees, in straight lines, all going the same direction. Never swirl it. Swirls trap air, and air pockets crack later.",
    visuals: [vid("clip-comb.mp4"), img("fig-trowel.png", "contain")],
  },
  {
    id: "s10",
    chapter: "Setting tile",
    title: "Set the tile, level the edges",
    bullets: ["Butter the back flat", "Press and slide 1/4\"", "Clips 2 per short side, 3 per long"],
    narration:
      "Skim a flat coat on the back of each tile, set it on the ledger, press it in and slide it about a quarter inch across the ridges and back. Slip a leveling clip under each edge and snug the wedge until the two faces are flush. Every few tiles, check the row with your level and pull one tile off to make sure the back is fully covered.",
    visuals: [vid("clip-set.mp4"), img("fig-clips.png", "contain")],
  },
  {
    id: "s11",
    chapter: "Setting tile",
    title: "Cut tile cleanly",
    bullets: ["Mark both ends", "One firm pass with the wheel", "Press to snap, smooth the edge"],
    narration:
      "Measure the gap at both ends and mark the tile. On the rail cutter, push the wheel across in one firm pass, never twice, then press the breaker to snap it. Use the wet saw for notches, thin strips and the forty five degree miters around your niche.",
    visuals: [vid("clip-cut.mp4"), img("sb12.png")],
  },
  {
    id: "s12",
    chapter: "Niche",
    title: "A trimless niche",
    bullets: ["Back first, then wall tile", "45° miters meet at the corners", "Shelf slopes slightly toward you"],
    narration:
      "Set the mosaic on the niche back first. Cut the wall tile edges around the opening at forty five degrees, leaving a hair of flat at the tip, then fit the shelf, sides and top so their miters close against them. The shelf already slopes toward you from the shim you put under the board, so water runs out.",
    visuals: [img("sb13.png"), img("fig-nicheslope.png", "contain")],
  },
  {
    id: "s13",
    chapter: "Setting tile",
    title: "Up to the ceiling, then the bottom row",
    bullets: ["Work up row by row", "Next day: remove the ledger", "1/8\" gap at the tub"],
    narration:
      "Keep working up the wall, one row at a time, shifting each row a third of a tile. The top row gets cut to fit under the ceiling. The next day, unscrew the ledger, measure each bottom piece separately, and set them on small spacers so there's an eighth inch gap above the tub.",
    visuals: [img("sb14.png"), img("sb15.png")],
  },
  {
    id: "s14",
    chapter: "Finishing",
    title: "Grout",
    bullets: ["Wait 24 hours after tiling", "Float at 45°, diagonal strokes", "Skip the corners and tub joint"],
    narration:
      "Wait a day, pull the clips, and clean out the joints. Press the grout in with the float held at forty five degrees, moving diagonally across the joints, then scrape off the extra. Leave the tub joint and the inside corners empty. Those get silicone, not grout.",
    visuals: [vid("clip-grout.mp4"), img("sb16.png")],
  },
  {
    id: "s15",
    chapter: "Finishing",
    title: "Silicone the tub joint",
    bullets: ["Fill the tub with water first", "Tape both sides", "Smooth once, pull tape wet"],
    narration:
      "Fill the tub with water so it settles to its working position. Tape both sides of the joint, run a steady bead of one hundred percent silicone, smooth it once with a soapy fingertip, and pull the tape right away. Give it a day before the first shower.",
    visuals: [vid("clip-caulk.mp4"), img("sb17.png")],
  },
  {
    id: "s16",
    chapter: "Done",
    title: "Enjoy it",
    bullets: ["About 72 hours before regular use", "Squeegee for the first weeks", "Check the labels on every product"],
    narration:
      "Install the valve trim and shower head, and give everything about three days to cure. That's it. One row at a time, you built this. When something comes up mid-job, the guide on your phone has the quick help cards and your exact measurements.",
    visuals: [img("finishedA.png", "contain"), img("finishedA2.png", "contain")],
  },
];
