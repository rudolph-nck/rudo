// Planning tutorial, told by the host character.
// Example wall: 60" wide, 80" from the tub rim's low spot to the ceiling,
// 12x24 tile laid horizontally, 1/8" joints, half offset (running bond),
// niche one row tall spanning three studs (finished 28-1/4" wide).

export type Pose = "thumbs" | "point" | "tape" | "level" | "think" | "base";
// [frame, x of the character on screen, pose once there]; he walks between marks.
export type Move = [number, number, Pose];
const HOME = 330, WALL = 650;
export type PlanScene = {
  id: string;
  chapter: string;
  title: string;
  pose: Pose;
  diagram: string;
  bullets: string[];
  narration: string;
  moves: Move[];
};

export const PLAN: PlanScene[] = [
  {
    id: "q01", chapter: "Start", title: "Plan before you tile", pose: "thumbs", diagram: "intro", moves: [[0, HOME, "base"], [150, WALL, "point"], [330, HOME, "thumbs"]],
    bullets: ["Where row one starts", "Where the niche goes", "Where the cuts land"],
    narration:
      "Hey there! Before we set a single tile, we're going to plan, just like you'd sketch where the furniture goes before moving in. We'll figure out three things: where the first row starts, where the niche goes, and where the cut pieces land. I'll use an example wall, sixty inches wide and eighty inches from the tub up to the ceiling. Your guide's Plan tab does the same math with your real numbers.",
  },
  {
    id: "q02", chapter: "Measure", title: "Measure in three places", pose: "tape", diagram: "measure", moves: [[0, HOME, "tape"], [190, WALL, "point"]],
    bullets: ["After the board and waterproofing", "Width: bottom, middle, top", "Height: left, middle, right"],
    narration:
      "Grab your tape measure. Measure after the cement board and waterproofing are on, because that's what the tile sticks to. Walls are like old picture frames: almost never perfectly square. So measure the width at the bottom, middle and top, and the height at the left, middle and right. That's six numbers. Write them all down.",
  },
  {
    id: "q03", chapter: "Measure", title: "Find the tub's low spot", pose: "level", diagram: "lowspot", moves: [[0, HOME, "level"], [120, WALL, "point"]],
    bullets: ["Level on the tub's edge", "Bubble floats to the HIGH side", "Mark above the lowest point"],
    narration:
      "Now set your level on the edge of the tub. A tub is like a table with one short leg. It's almost never perfectly level. The bubble floats toward the high side, so the low side is the other end. Put a pencil mark on the wall right above the lowest spot. Every height we measure starts from that mark.",
  },
  {
    id: "q04", chapter: "Rows", title: "Don't start on the tub", pose: "think", diagram: "fullstart", moves: [[0, HOME, "think"], [110, WALL, "point"]],
    bullets: ["Like books on a tilted shelf", "Every row would lean", "Top row = a skinny leftover"],
    narration:
      "Here's the trap most people fall into. If you set a full tile right on the tub, it's like stacking books on a tilted shelf. The whole stack leans. And at the top you get whatever's left over, maybe a skinny sliver against the ceiling. So we're not going to start on the tub.",
  },
  {
    id: "q05", chapter: "Rows", title: "Same size cut, top and bottom", pose: "point", diagram: "balance", moves: [[0, HOME, "base"], [40, WALL, "point"]],
    bullets: ["Row = 12\" tile + grout (two pennies thick)", "80\" holds 5 full rows", "Bottom ≈ 9-5/8\", top ≈ 9-1/2\""],
    narration:
      "Think of hanging a picture with the same space above and below it. Each row is a twelve inch tile plus a grout line about as thick as two pennies, so twelve and an eighth inches. Eighty inches holds five full rows. The leftover gets split between the top and the bottom: about nine and five eighths at the bottom and nine and a half at the top. Matching cuts look like you planned it.",
  },
  {
    id: "q06", chapter: "Rows", title: "Mark the ledger line", pose: "level", diagram: "ledger", moves: [[0, HOME, "level"], [220, WALL, "point"]],
    bullets: ["1/8\" gap + 9-5/8\" piece + 1/8\" grout", "= 9-7/8\" above the low spot", "Level line on all 3 walls"],
    narration:
      "Now stack it up from your low spot mark: an eighth inch gap for caulk, the nine and five eighths bottom piece, and an eighth for the grout line. That's nine and seven eighths. Mark it, then draw a level line across all three walls, and screw a straight board along it. It's a temporary shelf that holds your first full row while the thinset sets up.",
  },
  {
    id: "q07", chapter: "Niche", title: "Niche height: one row tall", pose: "point", diagram: "nicheheight", moves: [[0, HOME, "think"], [200, WALL, "point"]],
    bullets: ["Like a mail slot in a brick wall", "Shelf at 34-1/8\", top at 46-1/8\"", "Top and bottom on grout lines"],
    narration:
      "Your niche is exactly one row tall, like a mail slot built into a brick wall. Pick the row near chest height, where you can grab the shampoo without bending over. On this wall that row runs from thirty four and an eighth up to forty six and an eighth. Since the top and bottom of the niche sit right on grout lines, there are no skinny strips above or below it.",
  },
  {
    id: "q08", chapter: "Niche", title: "Three studs wide", pose: "tape", diagram: "studs", moves: [[0, HOME, "tape"], [160, WALL, "point"]],
    bullets: ["Studs = the wall's ribs, every 16\"", "Middle stud comes out (non-load-bearing)", "30-1/2\" between → niche 28-1/4\" wide"],
    narration:
      "Studs are like the ribs inside your wall, usually every sixteen inches. Your niche spans three of them, so the middle one gets cut out, and only on a wall that isn't load bearing. Between the two outside studs there's thirty and a half inches. Take away the board, thinset and tile that line each side, and your finished niche comes out about twenty eight and a quarter inches wide.",
  },
  {
    id: "q09", chapter: "Layout", title: "Half offset: center a tile on the niche", pose: "think", diagram: "halfoffset", moves: [[0, HOME, "think"], [170, WALL, "point"]],
    bullets: ["Rows shift half a tile, like bricks", "Center a full tile on the niche", "Corners ≈ 5-13/16\", beside niche ≈ 15-13/16\""],
    narration:
      "With a half offset, each row shifts half a tile, just like the bricks on a house. Here's the trick: center a full tile on the middle of the niche. Then every other row has a grout line right down the center, and both sides come out the same, like a mirror. The corner pieces are about five and thirteen sixteenths, and the pieces beside the niche are about fifteen and thirteen sixteenths. No slivers anywhere. One tip: long tiles can have a slight bow, so check that your tile box says a half offset is okay, and use leveling clips.",
  },
  {
    id: "q10", chapter: "Niche", title: "Frame the rough opening", pose: "tape", diagram: "nicheframe", moves: [[0, HOME, "tape"], [140, WALL, "point"]],
    bullets: ["Hole is bigger than the niche, like a picture frame", "Add 1-1/8\" on every side", "30-1/2\" × 14-1/4\" · blocks at 33\" and 47-1/4\""],
    narration:
      "The hole in the framing has to be bigger than the finished niche, the same way a picture frame is bigger than the picture, because board, thinset and tile line the inside. Add one and an eighth on every side. That makes the rough opening thirty and a half wide, exactly the space between the outside studs, and fourteen and a quarter tall. The top of the bottom block sits at thirty three inches, and the bottom of the top block at forty seven and a quarter.",
  },
  {
    id: "q11", chapter: "Layout", title: "Draw the center line", pose: "level", diagram: "centerline", moves: [[0, HOME, "level"], [60, WALL, "point"]],
    bullets: ["Plumb line at the wall's center", "Niche rows: middle of a tile", "Other rows: a grout line"],
    narration:
      "Last step: draw a plumb line, straight up and down, at the center of the wall, from the ledger to the ceiling. Think of it as the backbone of your layout. In the niche rows it runs through the middle of a tile, and in the other rows it's a grout line. Before you commit, hold a tile up by the valve, so a cut doesn't land right in the middle of the trim plate.",
  },
  {
    id: "q12", chapter: "Done", title: "Your plan checklist", pose: "thumbs", diagram: "recap", moves: [[0, HOME, "thumbs"]],
    bullets: ["Low spot marked", "Ledger line level on 3 walls", "Niche on grout lines, 3 studs wide", "Tile centered on the niche", "Center line drawn"],
    narration:
      "And that's the plan! Low spot marked, ledger line level on all three walls, niche sitting right on the grout lines, a tile centered on the niche, and your center line drawn. Now tiling is just following the lines. Put your real measurements in the guide and make sure they match before you cut a single tile. You've got this!",
  },
];
