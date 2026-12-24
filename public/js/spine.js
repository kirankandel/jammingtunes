// One record on a shelf (see record-shelf.js): the spine is always there, the sleeve shows once it's pulled out.

/**
 * @param {{
 *   className?: string,
 *   videoId: string,
 *   title: string,
 *   fullTitle: string,
 *   note: string,
 *   control?: HTMLElement | null,
 *   details: HTMLElement[],
 * }} options
 *   fullTitle is YouTube's own, shown on hover; note sits at the end of the spine; control stays on
 *   the spine, in reach without pulling the record out; details go in the sleeve beside the picture.
 */
export function spine({ className = "", videoId, title, fullTitle, note, control = null, details }) {
  const item = make("li", `track spine ${className}`.trim());
  const toggle = make("button", "spine-toggle");
  toggle.type = "button";
  const name = make("span", "track-title", title);
  name.title = fullTitle;
  toggle.append(name, make("span", "spine-note", note));

  const art = make("img", "track-art");
  art.src = `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/mqdefault.jpg`;
  art.alt = "";
  const sleeve = make("div", "sleeve");
  sleeve.append(art, ...details);
  const fold = make("div", "sleeve-fold");
  fold.append(sleeve);

  item.append(toggle, ...(control ? [control] : []), fold);
  return item;
}

function make(tag, className, text = "") {
  return Object.assign(document.createElement(tag), { className, textContent: text });
}
