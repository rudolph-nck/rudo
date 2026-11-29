// Planning tutorial: measuring, ledger height, niche placement.
// Example wall: 60" wide, 80" from the tub rim's low spot to the ceiling,
// 12x24 tile laid horizontally with a 1/8" joint and a 1/3 offset,
// 24" x 12" mitered niche one row tall. Numbers come from the guide's layout math.

export type Pose = "thumbs" | "point" | "tape" | "level" | "think";
export type PlanScene = {
  id: string;
  chapter: string;
  title: string;
  pose: Pose;
  diagram: string;
  bullets: string[];
  narration: string;
};

export const PLAN: PlanScene[] = [
  {
    id: "p01", chapter: "Start", title: "Plan before you tile", pose: "thumbs", diagram: "intro",
    bullets: ["Where row one starts", "Where the niche sits", "Where the cuts land"],
    narration:
      "Hi! Most tile jobs are won or lost before the first tile goes on the wall. Today we're only planning. We'll decide three things: where the first full row starts, where the niche goes, and where the cut pieces end up. We'll use an example wall that's sixty inches wide and eighty inches from the tub to the ceiling. Put your own numbers in the guide's Plan tab and it does the same math for you.",
  },
  {
    id: "p02", chapter: "Measure", title: "Measure in three places", pose: "tape", diagram: "measure",
    bullets: ["After the board and membrane are on", "Width: bottom, middle, top", "Height: left, middle, right"],
    narration:
      "Measure after the cement board and waterproofing are on, because that's the surface the tile sits on. Measure the width at the bottom, the middle and the top. Then measure the height from the tub rim to the ceiling at the left, the middle and the right. Walls are never perfectly square, so write all six numbers down.",
  },
  {
    id: "p03", chapter: "Measure", title: "Find the tub's low spot", pose: "level", diagram: "lowspot",
    bullets: ["Level on the tub rim", "Mark the lowest point", "Measure up from there"],
    narration:
      "Now set your level on the tub rim. Tubs are almost never perfectly level. Find the lowest point and put a pencil mark on the wall right above it. Every height in this plan is measured up from that low spot.",
  },
  {
    id: "p04", chapter: "Rows", title: "Don't start with a full tile", pose: "think", diagram: "fullstart",
    bullets: ["Rows would follow the tub's tilt", "Top cut is whatever is left", "Cut both ends evenly instead"],
    narration:
      "Why not just set a full tile on the tub and go up? Two reasons. Every row would follow the tub's tilt, so your lines would run downhill. And the top row would be whatever is left over, sometimes a thin sliver against the ceiling. Instead, we'll make the bottom and top cuts about the same size.",
  },
  {
    id: "p05", chapter: "Rows", title: "Balance the top and bottom", pose: "point", diagram: "balance",
    bullets: ["Each row = 12\" tile + 1/8\" joint", "5 full rows = 60-5/8\"", "Bottom ≈ 9-5/8\", top ≈ 9-1/2\""],
    narration:
      "Each row takes up twelve and one eighth inches: the tile plus one grout joint. Eighty inches fits five full rows, which use about sixty and five eighths. What's left, about nineteen inches, gets split between the bottom row and the top row. So the bottom cut is about nine and five eighths, and the top cut is about nine and a half. Two matching cuts look planned. A sliver looks like a mistake.",
  },
  {
    id: "p06", chapter: "Rows", title: "Mark the ledger line", pose: "level", diagram: "ledger",
    bullets: ["1/8\" gap + bottom cut + 1/8\" joint", "Ledger top: 9-7/8\" above the low spot", "Level line on all three walls"],
    narration:
      "Now add it up from the low spot: an eighth inch gap for caulk, the nine and five eighths bottom cut, and one eighth for the grout joint. That's nine and seven eighths. Make a mark at that height, then use your level to draw a line across the back wall and both side walls. Screw a straight board along that line. That's your ledger, and the first full row sits on it.",
  },
  {
    id: "p07", chapter: "Niche", title: "Set the niche height on grout lines", pose: "point", diagram: "nicheheight",
    bullets: ["Rows start at 9-7/8, 22, 34-1/8, 46-1/4…", "Niche = one row tall: 12\"", "Opening: 34-1/8\" to 46-1/8\""],
    narration:
      "Write down where every row starts: nine and seven eighths, twenty two, thirty four and an eighth, forty six and a quarter, and so on. Your niche is exactly one row tall, twelve inches. Pick the row closest to chest height. Here the opening runs from thirty four and an eighth up to forty six and an eighth. The shelf and the top both land on grout lines, so there are no skinny strips above or below the niche.",
  },
  {
    id: "p08", chapter: "Niche", title: "Slide the niche to avoid slivers", pose: "think", diagram: "nicheslide",
    bullets: ["Niche sides = joints in its row", "Centered: 1-3/4\" corner slivers", "Moved 2-1/8\" left: smallest ≈ 4\""],
    narration:
      "The niche takes the place of one tile, so its sides are grout joints. That locks in the joints for every row. With a one-third offset, each row shifts eight inches, so check all three row positions at both corners. Centered on this wall, two rows end in one and three quarter inch slivers. Slide the niche two and an eighth inches to the left, and the smallest piece grows to almost four inches. Try a few spots on paper before you frame anything.",
  },
  {
    id: "p09", chapter: "Niche", title: "Frame the rough opening", pose: "tape", diagram: "nicheframe",
    bullets: ["Add 1-1/8\" on every side", "Rough opening 26-1/4\" × 14-1/4\"", "Blocks at 33\" and 47-1/4\""],
    narration:
      "The framing has to be bigger than the finished niche, because cement board, thinset and tile line every side. That adds about one and one eighth inches all the way around. So a twenty four by twelve inch finished niche needs a rough opening twenty six and a quarter wide and fourteen and a quarter tall. The top of the bottom block sits at thirty three inches above the low spot, and the bottom of the top block at forty seven and a quarter. Fill any extra width with a stud scrap.",
  },
  {
    id: "p10", chapter: "Layout", title: "Snap your reference lines", pose: "level", diagram: "plumb",
    bullets: ["Plumb line at the niche's left joint", "Offset rows: 8\" and 16\" over", "Check against the valve"],
    narration:
      "Last, draw a plumb line straight up and down at the niche's left edge, from the ledger to the ceiling. Tiles in the niche's row start on that line. The next row starts eight inches to one side, and the row after that sixteen. Hold a tile up and check where the joints fall around the valve and shower head, so a cut isn't running right through the middle.",
  },
  {
    id: "p11", chapter: "Done", title: "Your plan checklist", pose: "thumbs", diagram: "recap",
    bullets: ["Low spot marked", "Ledger line level on 3 walls", "Niche on grout lines, no slivers", "Plumb reference line drawn"],
    narration:
      "That's the whole plan. You've marked the low spot, leveled your ledger line on all three walls, put the niche right on the grout lines, slid it so no cut is too thin, and drawn your reference line. Now the tiling is just following lines. Open the guide, enter your real measurements, and check that your numbers match before you cut a single tile.",
  },
];
