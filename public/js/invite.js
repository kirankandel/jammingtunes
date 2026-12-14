// Shared by the guest room and the host deck: fetch the invite, show it, and export it as a
// shareable PNG card. Web Share and the async clipboard need HTTPS, which a LAN app doesn't
// have, so a downloaded image is the one sharing path that works on every phone.

import { showCopyLink } from "./dialogs.js";

const CARD = { width: 1080, height: 1350, qrSize: 720 };
const COLORS = { paper: "#f3eee4", ink: "#1b1a17", soft: "#5c574d", signal: "#e2462b" };
const FONTS = {
  display: '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif',
  mono: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace',
};

export async function fetchInvite() {
  const response = await fetch("/api/invite");
  if (!response.ok) throw new Error(`Invite request failed with ${response.status}`);
  return response.json();
}

export function formatCode(code) {
  return `${code.slice(0, 3)} ${code.slice(3)}`;
}

export async function downloadInviteCard(invite) {
  const canvas = document.createElement("canvas");
  canvas.width = CARD.width;
  canvas.height = CARD.height;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = COLORS.paper;
  ctx.fillRect(0, 0, CARD.width, CARD.height);

  const margin = 96;
  ctx.fillStyle = COLORS.soft;
  ctx.font = `28px ${FONTS.mono}`;
  ctx.fillText("JAMMINGTUNES", margin, 120);
  ctx.textAlign = "right";
  ctx.fillText(invite.name ? `FOR ${invite.name.toUpperCase()}` : "JT–001", CARD.width - margin, 120);
  ctx.textAlign = "left";
  ctx.fillStyle = COLORS.ink;
  ctx.fillRect(margin, 140, CARD.width - margin * 2, 2);

  drawHeadline(ctx, margin, 270, CARD.width - margin * 2);

  const qrImage = await svgToImage(invite.qrSvg);
  const qrX = (CARD.width - CARD.qrSize) / 2;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(qrImage, qrX, 330, CARD.qrSize, CARD.qrSize);

  ctx.textAlign = "center";
  ctx.fillStyle = COLORS.soft;
  ctx.font = `30px ${FONTS.mono}`;
  ctx.fillText(
    invite.name ? `SCAN ON THE SAME WI-FI · ${invite.name.toUpperCase()}'S CODE` : "SCAN ON THE SAME WI-FI · OR ENTER",
    CARD.width / 2,
    1130,
  );
  ctx.fillStyle = COLORS.ink;
  ctx.font = `84px ${FONTS.mono}`;
  ctx.fillText(formatCode(invite.accessCode), CARD.width / 2, 1225);
  ctx.fillStyle = COLORS.soft;
  ctx.font = `28px ${FONTS.mono}`;
  ctx.fillText(invite.link.replace(/#.*$/, ""), CARD.width / 2, 1280);

  const blob = await new Promise((resolve, reject) =>
    canvas.toBlob((result) => (result ? resolve(result) : reject(new Error("Could not render the invite"))), "image/png"),
  );
  triggerDownload(blob, invite.name ? `jammingtunes-invite-${slug(invite.name)}.png` : "jammingtunes-invite.png");
}

// "Get on the *record.*" in two fonts on one line. Each part is measured in the font it is drawn
// in, so the italic word starts exactly after the regular words; the size shrinks to fit if a
// fallback font renders wider than expected.
function drawHeadline(ctx, x, baseline, maxWidth) {
  const lead = "Get on the ";
  const accent = "record.";
  const regular = (size) => `${size}px ${FONTS.display}`;
  const italic = (size) => `italic ${size}px ${FONTS.display}`;

  let size = 96;
  const widthAt = (fontSize) => {
    ctx.font = regular(fontSize);
    const leadWidth = ctx.measureText(lead).width;
    ctx.font = italic(fontSize);
    return { leadWidth, total: leadWidth + ctx.measureText(accent).width };
  };
  let { leadWidth, total } = widthAt(size);
  if (total > maxWidth) {
    size = Math.floor((size * maxWidth) / total);
    ({ leadWidth } = widthAt(size));
  }

  ctx.textAlign = "left";
  ctx.fillStyle = COLORS.ink;
  ctx.font = regular(size);
  ctx.fillText(lead, x, baseline);
  ctx.fillStyle = COLORS.signal;
  ctx.font = italic(size);
  ctx.fillText(accent, x + leadWidth, baseline);
}

function slug(name) {
  return name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || "guest";
}

function svgToImage(svg) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Could not draw the QR code"));
    };
    image.src = url;
  });
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.append(link);
  link.click();
  link.remove();
  // Safari reads the blob after click() returns; revoking immediately can cancel the download.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Copies the invite's full link, code and name included, so whoever opens it joins without typing.
 * The async clipboard only works on https or localhost; guests reach the app over plain http, so
 * the older copy command is the fallback, and if a browser blocks both the link is shown to copy.
 */
export async function copyInviteLink(link) {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(link);
      return true;
    } catch (error) {
      console.warn("Clipboard refused the link, trying the fallback:", error);
    }
  }
  const field = Object.assign(document.createElement("textarea"), { value: link, readOnly: true });
  field.style.position = "fixed";
  field.style.opacity = "0";
  (document.querySelector("dialog[open]") ?? document.body).append(field);
  field.select();
  const copied = document.execCommand("copy");
  field.remove();
  if (!copied) await showCopyLink(link);
  return copied;
}

const COPIED_FOR_MS = 2000;

/** Wires a Copy link button: copies whatever link() returns and says "Copied" for a moment. */
export function attachCopyLinkButton(button, link) {
  const label = button.textContent;
  let reset = null;
  button.addEventListener("click", async () => {
    const value = link();
    if (!value) return;
    if (!(await copyInviteLink(value))) return;
    button.textContent = "Copied";
    clearTimeout(reset);
    reset = setTimeout(() => (button.textContent = label), COPIED_FOR_MS);
  });
}
