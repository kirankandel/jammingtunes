// Small marks beside a person's name from shout-outs: a flame while they're on a streak, a heart
// while they're the crowd favourite. Drawn as icons, so they sit at text size on every device.

const SVG_NS = "http://www.w3.org/2000/svg";

const BADGES = {
  "on-fire": {
    label: "On fire",
    path: "M8 1.5c.4 2.3 3.5 3.9 3.5 7.4A3.5 3.5 0 0 1 8 14.5a3.5 3.5 0 0 1-3.5-3.6c0-1.7.9-2.8 1.8-3.6.1 1.1.6 1.9 1.4 2.2C7.2 7.2 7.3 4 8 1.5z",
  },
  "crowd-favourite": {
    label: "Crowd favourite",
    path: "M8 14S2.5 10.6 2.5 6.8C2.5 4.6 4 3 5.8 3c1 0 1.8.5 2.2 1.3C8.4 3.5 9.2 3 10.2 3c1.8 0 3.3 1.6 3.3 3.8C13.5 10.6 8 14 8 14z",
  },
};

/** The badges a person holds, as elements to put after their name. Unknown badges are skipped. */
export function badgeMarks(badges = []) {
  return badges.filter((badge) => BADGES[badge]).map((badge) => {
    const { label, path } = BADGES[badge];
    const mark = document.createElement("span");
    mark.className = `badge badge-${badge}`;
    mark.title = label;
    mark.setAttribute("role", "img");
    mark.setAttribute("aria-label", label);
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("aria-hidden", "true");
    const shape = document.createElementNS(SVG_NS, "path");
    shape.setAttribute("d", path);
    svg.append(shape);
    mark.append(svg);
    return mark;
  });
}
