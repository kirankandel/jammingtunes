// Host-only tools on the deck: adding songs as Host, and personal invites.
// Playback lives in player.js; this module only talks to /api/host/*.

import { confirmAction } from "./dialogs.js";
import { attachCopyLinkButton, downloadInviteCard, formatCode } from "./invite.js";
import { attachSearch } from "./search.js";
import { displayTitle } from "./titles.js";

const $ = (id) => document.getElementById(id);

let invitesByCode = new Map();
let dialogInvite = null;

export function initHostTools(queuedIds) {
  attachSearch({ form: $("add-form"), input: $("link"), queuedIds, playlistUrl: "/api/host/playlist", addPlaylist: addPlaylistAsHost });
  $("add-form").addEventListener("submit", addTrackAsHost);
  $("invite-form").addEventListener("submit", createInvite);
  $("invite-list").addEventListener("click", onInviteListClick);
  $("invite-dialog-close").addEventListener("click", () => $("invite-dialog").close());
  $("invite-dialog-download").addEventListener("click", downloadDialogInvite);
  attachCopyLinkButton($("invite-dialog-copy"), () => dialogInvite?.link);
  loadInvites();
}

// --- Adding songs ----------------------------------------------------------

async function addTrackAsHost(event) {
  event.preventDefault();
  const input = $("link");
  const link = input.value.trim();
  if (!link) return input.focus();

  const button = event.currentTarget.querySelector(".add-button");
  button.disabled = true;
  showMessage("add-message", "Checking with YouTube…");
  try {
    const { ok, body } = await postJson("/api/host/queue", { link });
    if (!ok) return showMessage("add-message", body.error, "error");
    input.value = "";
    if (body.saved) {
      return showMessage("add-message", `Saved “${displayTitle(body.saved.title)}” for later. It joins Up next when one of yours has played.`);
    }
    const left = body.remainingAdds === 0 ? "Anything more you add is saved for later." : `${body.remainingAdds} more for now.`;
    showMessage("add-message", `Added “${displayTitle(body.track.title)}”. ${left}`);
  } catch (error) {
    console.error(error);
    showMessage("add-message", "Couldn't reach the server.", "error");
  } finally {
    button.disabled = false;
  }
}

async function addPlaylistAsHost(link) {
  const button = $("add-form").querySelector(".add-button");
  button.disabled = true;
  showMessage("add-message", "Adding the songs…");
  try {
    const { ok, body } = await postJson("/api/host/queue/playlist", { link });
    if (!ok) return showMessage("add-message", body.error, "error");
    $("link").value = "";
    showMessage("add-message", body.message);
  } catch (error) {
    console.error(error);
    showMessage("add-message", "Couldn't reach the server.", "error");
  } finally {
    button.disabled = false;
  }
}

// --- Personal invites ------------------------------------------------------

async function loadInvites() {
  try {
    const response = await fetch("/api/host/invites");
    if (!response.ok) throw new Error(`Invite list failed with ${response.status}`);
    renderInvites((await response.json()).invites);
  } catch (error) {
    console.error(error);
    showMessage("invite-message", "Couldn't load invites.", "error");
  }
}

export function renderInvites(invites) {
  invitesByCode = new Map(invites.map((invite) => [invite.accessCode, invite]));
  $("invite-list").replaceChildren(...invites.map(renderInviteRow));
}

function renderInviteRow(invite) {
  const row = document.createElement("li");
  row.className = "invite-row";
  row.dataset.joined = String(invite.joined);

  const text = document.createElement("div");
  text.append(
    Object.assign(document.createElement("div"), { className: "invite-row-name", textContent: invite.name }),
    Object.assign(document.createElement("div"), {
      className: "invite-row-meta",
      textContent: `${formatCode(invite.accessCode)} · ${invite.joined ? "joined" : "waiting"}`,
    }),
  );

  row.append(text, actionButton("QR", "show", invite), actionButton("Revoke", "revoke", invite));
  return row;
}

function actionButton(label, action, invite) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "text-button";
  button.textContent = label;
  button.dataset.action = action;
  button.dataset.code = invite.accessCode;
  button.setAttribute("aria-label", `${label} invite for ${invite.name}`);
  return button;
}

async function createInvite(event) {
  event.preventDefault();
  const input = $("invite-name");
  const name = input.value.trim();
  if (!name) return input.focus();

  try {
    const { ok, body } = await postJson("/api/host/invites", { name });
    if (!ok) return showMessage("invite-message", body.error, "error");
    input.value = "";
    $("invite-message").hidden = true;
    openInviteDialog(body.invite);
  } catch (error) {
    console.error(error);
    showMessage("invite-message", "Couldn't reach the server.", "error");
  }
}

function onInviteListClick(event) {
  const button = event.target.closest("button[data-action]");
  const invite = button && invitesByCode.get(button.dataset.code);
  if (!invite) return;
  if (button.dataset.action === "show") openInviteDialog(invite);
  if (button.dataset.action === "revoke") revokeInvite(invite);
}

async function revokeInvite(invite) {
  const confirmed = await confirmAction({
    title: `Revoke ${invite.name}'s invite?`,
    body: "If they're in the room, they'll be removed.",
    confirmLabel: "Revoke",
  });
  if (!confirmed) return;
  try {
    const response = await fetch(`/api/host/invites/${invite.accessCode}`, { method: "DELETE" });
    if (!response.ok) showMessage("invite-message", (await response.json()).error, "error");
  } catch (error) {
    console.error(error);
    showMessage("invite-message", "Couldn't reach the server.", "error");
  }
}

function openInviteDialog(invite) {
  dialogInvite = invite;
  $("invite-dialog-title").textContent = `For ${invite.name}`;
  $("invite-dialog-qr").innerHTML = invite.qrSvg; // server-generated SVG, no user input
  $("invite-dialog-code").textContent = formatCode(invite.accessCode);
  $("invite-dialog-link").textContent = invite.link.replace(/#.*$/, "");
  $("invite-dialog").showModal();
}

async function downloadDialogInvite() {
  if (!dialogInvite) return;
  const button = $("invite-dialog-download");
  button.disabled = true;
  try {
    await downloadInviteCard(dialogInvite);
  } catch (error) {
    console.error(error);
  } finally {
    button.disabled = false;
  }
}

// --- Helpers ---------------------------------------------------------------

async function postJson(url, payload) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return { ok: response.ok, body: await response.json() };
}

export function showMessage(id, text, tone = "info") {
  const element = $(id);
  element.textContent = text;
  element.dataset.tone = tone;
  element.hidden = false;
}
