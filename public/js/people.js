// The deck's People panel: everyone seated, with rename, kick, ban and co-host, plus the banned list.
// The server pushes a fresh view on every change; this module only renders it and sends actions.

import { badgeMarks } from "./badges.js";
import { confirmAction } from "./dialogs.js";
import { renderKeyed } from "./keyed-list.js";

const $ = (id) => document.getElementById(id);

let latestView = { people: [], bans: [], waiting: [] };
// From the room state: co-hosts in rank order, and whether each holds powers right now.
let cohosts = [];
// Seats made hosts, from the room state too.
let hosts = [];
// Shout-out badges by seat, shown after each name.
let badges = {};
// The deck's host chooses co-hosts and can act on anyone; a co-host can't act on co-hosts.
let viewerIsHost = true;
// On a co-host's phone, their own row is left out: they can't act on themselves.
let selfSeatId = null;
const baseTitle = document.title;
const BLOCK_CHOICES = [
  { label: "15 min", minutes: 15 },
  { label: "1 hour", minutes: 60 },
  { label: "4 hours", minutes: 240 },
  { label: "Rest of session", minutes: null },
];

// While the host is renaming or choosing a block, live updates are held back so it isn't wiped.
let editingSeatId = null;

/** @param {{ viewerIsHost?: boolean }} [options] */
export function initPeople({ viewerIsHost: isHost = true } = {}) {
  viewerIsHost = isHost;
  $("people-list").addEventListener("click", onPeopleClick);
  $("ban-list").addEventListener("click", onBanClick);
  $("waiting-list").addEventListener("click", onWaitingClick);
}

// Rendered even while renaming: someone at the door shouldn't wait on the host's typing.
function renderWaiting(waiting) {
  $("waiting").hidden = waiting.length === 0;
  $("waiting-list").replaceChildren(...waiting.map(renderWaitingRow));
  document.title = waiting.length > 0 ? `(${waiting.length}) ${baseTitle}` : baseTitle;
}

function renderWaitingRow(request) {
  const row = document.createElement("li");
  row.className = "person-row";
  row.dataset.requestId = request.id;
  const text = document.createElement("div");
  text.className = "person-text";
  const name = Object.assign(document.createElement("div"), { className: "invite-row-name", textContent: request.name });
  // A co-host's requests share one card, so each says what it's about.
  if (!viewerIsHost) name.append(Object.assign(document.createElement("span"), { className: "waiting-wish", textContent: " wants to join" }));
  text.append(
    name,
    ...deviceLines(request),
  );
  const letIn = actionButton("Let in", "approve", request);
  letIn.className = "add-button button-small";
  const turnAway = actionButton("Turn away", "decline", request);
  row.append(text, letIn, turnAway);
  return row;
}

async function onWaitingClick(event) {
  const button = event.target.closest("button[data-action]");
  const row = button?.closest(".person-row");
  if (!row) return;
  button.disabled = true;
  const error = await send(`/api/host/requests/${encodeURIComponent(row.dataset.requestId)}/${button.dataset.action}`, "POST");
  if (error) {
    showPeopleMessage(error, $("waiting-message") ?? $("people-message"));
    button.disabled = false;
  }
}

/** The co-host's own seat, so People can leave them out. */
export function setSelfSeat(seatId) {
  if (seatId === selfSeatId) return;
  selfSeatId = seatId;
  renderPeople(latestView);
}

/** Co-hosts come with the room state rather than the people view; re-render when they change. */
export function setBadges(next) {
  if (JSON.stringify(next) === JSON.stringify(badges)) return;
  badges = next;
  renderPeople(latestView);
}

export function setCohosts(next) {
  if (JSON.stringify(next) === JSON.stringify(cohosts)) return;
  cohosts = next;
  renderPeople(latestView);
}

export function setHosts(next) {
  if (JSON.stringify(next) === JSON.stringify(hosts)) return;
  hosts = next;
  renderPeople(latestView);
}

export function renderPeople(view) {
  latestView = view;
  renderWaiting(view.waiting);
  if (editingSeatId) return;

  const { bans } = view;
  const people = view.people.filter((person) => person.seatId !== selfSeatId);
  const online = people.filter((person) => person.online).length;
  $("people-count").textContent = people.length === 0 ? (viewerIsHost ? "nobody yet" : "nobody else yet") : `${online} of ${people.length} online`;
  const tabCount = $("people-tab-count");
  if (tabCount) tabCount.textContent = online > 0 ? String(online) : "";
  renderKeyed($("people-list"), people, {
    key: (person) => person.seatId,
    signature: (person) => [person, cohosts.find((entry) => entry.seatId === person.seatId) ?? null, hosts.includes(person.seatId), viewerIsHost, badges[person.seatId] ?? null],
    render: renderPersonRow,
  });
  $("people-empty").hidden = people.length > 0;

  $("bans").hidden = bans.length === 0;
  $("ban-list").replaceChildren(...bans.map(renderBanRow));
}

function nameLine(person) {
  const line = Object.assign(document.createElement("div"), { className: "invite-row-name", textContent: person.name });
  line.append(...badgeMarks(badges[person.seatId]));
  return line;
}

function renderPersonRow(person) {
  const row = document.createElement("li");
  row.className = "person-row";
  row.dataset.online = String(person.online);
  row.dataset.seatId = person.seatId;

  const songs = person.queued === 1 ? "1 song" : `${person.queued} songs`;
  const details = [person.ip, person.via === "invite" ? "invite" : "code", songs, person.online ? null : "away"].filter(Boolean).join(" · ");
  const text = document.createElement("div");
  text.className = "person-text";
  text.append(
    nameLine(person),
    ...deviceLines(person).slice(0, 1),
    Object.assign(document.createElement("div"), { className: "person-meta", textContent: details }),
    roleLine(person),
  );

  row.append(text);
  const isCohost = cohosts.some((entry) => entry.seatId === person.seatId);
  const isHost = hosts.includes(person.seatId);
  if (viewerIsHost || !(isCohost || isHost)) {
    const actions = [actionButton("Rename", "rename", person), dangerButton("Kick", "kick", person), dangerButton("Block", "block", person)];
    row.append(...(viewerIsHost ? [...cohostButtons(person, isCohost, isHost), hostButton(person, isHost), ...actions] : [actionMenu(person, actions)]));
  }
  return row;
}

// A phone has no room for three actions on every row, so a co-host gets them behind one button.
function actionMenu(person, actions) {
  const menu = Object.assign(document.createElement("details"), { className: "person-menu" });
  const summary = Object.assign(document.createElement("summary"), { className: "person-menu-button", textContent: "⋯" });
  summary.setAttribute("aria-label", `Actions for ${person.name}`);
  const items = Object.assign(document.createElement("div"), { className: "person-menu-items" });
  items.append(...actions);
  menu.append(summary, items);
  menu.addEventListener("toggle", () => {
    if (!menu.open) return;
    for (const other of $("people-list").querySelectorAll(".person-menu[open]")) if (other !== menu) other.open = false;
  });
  return menu;
}

// A host can already do everything a co-host can, so there's nothing to offer them.
function cohostButtons(person, isCohost, isHost) {
  if (!isCohost) return isHost ? [] : [actionButton("Make co-host", "cohost", person)];
  const button = actionButton("End co-host", "uncohost", person);
  button.setAttribute("aria-label", `Remove ${person.name} as co-host`);
  return [button];
}

function hostButton(person, isHost) {
  if (!isHost) return actionButton("Make host", "host", person);
  const button = actionButton("End host", "unhost", person);
  button.setAttribute("aria-label", `Remove ${person.name} as host`);
  return button;
}

// "★ Host", "★ Co-host 1", or "paused until more join".
function roleLine(person) {
  const line = document.createElement("div");
  line.className = "person-cohost";
  if (hosts.includes(person.seatId)) line.append(Object.assign(document.createElement("span"), { className: "cohost-badge", textContent: "★ Host" }), " ");
  const cohost = cohosts.find((entry) => entry.seatId === person.seatId);
  if (!cohost) return line;
  const label = cohost.active ? `★ Co-host ${cohost.rank}` : `★ Co-host ${cohost.rank} · paused until more join`;
  line.append(Object.assign(document.createElement("span"), { className: cohost.active ? "cohost-badge" : "cohost-badge is-paused", textContent: label }));
  return line;
}

// The host sees each device and address; a co-host's view leaves them out, so nothing is shown.
function deviceLines(subject) {
  if (!("ip" in subject)) return [];
  return [
    Object.assign(document.createElement("div"), { className: "person-meta", textContent: subject.device ?? "Unknown device" }),
    Object.assign(document.createElement("div"), { className: "person-meta", textContent: subject.ip }),
  ];
}

function renderBanRow(ban) {
  const row = document.createElement("li");
  row.className = "person-row";
  const text = document.createElement("div");
  text.className = "person-text";
  text.append(
    Object.assign(document.createElement("div"), { className: "invite-row-name", textContent: ban.name }),
    Object.assign(document.createElement("div"), { className: "person-meta", textContent: [ban.ip, blockedUntil(ban)].filter(Boolean).join(" · ") }),
  );
  const unban = actionButton(ban.until === null ? "Unban" : "Lift", "unban", ban);
  unban.dataset.banId = ban.id;
  row.append(text, unban);
  return row;
}

function actionButton(label, action, subject) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "text-button";
  button.textContent = label;
  button.dataset.action = action;
  button.setAttribute("aria-label", `${label} ${subject.name}`);
  return button;
}

function dangerButton(label, action, subject) {
  const button = actionButton(label, action, subject);
  button.dataset.tone = "danger";
  return button;
}

function onPeopleClick(event) {
  const button = event.target.closest("button[data-action]");
  const row = button?.closest(".person-row");
  const person = row && latestView.people.find((p) => p.seatId === row.dataset.seatId);
  if (!person) return;
  if (button.dataset.action === "rename") startRename(row, person);
  if (button.dataset.action === "kick") removePerson(person, "kick");
  if (button.dataset.action === "block") chooseBlock(row, person);
  if (button.dataset.action === "host") makeHost(button, person);
  if (button.dataset.action === "unhost") removeHost(person);
  if (button.dataset.action === "cohost" || button.dataset.action === "uncohost") setCohost(button, person);
}

async function makeHost(button, person) {
  button.disabled = true;
  const error = await send(`/api/host/hosts/${encodeURIComponent(person.seatId)}`, "POST");
  if (error) {
    showPeopleMessage(error);
    button.disabled = false;
  }
}

export async function removeHost(person) {
  const confirmed = await confirmAction({
    title: `Remove ${person.name} as host?`,
    body: "Their host deck closes. They stay in the room.",
    confirmLabel: "Remove as host",
  });
  if (!confirmed) return;
  const error = await send(`/api/host/hosts/${encodeURIComponent(person.seatId)}`, "DELETE");
  if (error) showPeopleMessage(error);
}

async function setCohost(button, person) {
  button.disabled = true;
  const method = button.dataset.action === "cohost" ? "POST" : "DELETE";
  const error = await send(`/api/host/cohosts/${encodeURIComponent(person.seatId)}`, method);
  if (error) {
    showPeopleMessage(error);
    button.disabled = false;
  }
}

function blockedUntil(ban) {
  if (ban.until === null) return "banned this session";
  const time = new Date(ban.until).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return `suspended until ${time}`;
}

// Suspensions keep the person's songs queued, since they're coming back; a ban clears them.
function chooseBlock(row, person) {
  editingSeatId = person.seatId;
  delete row.dataset.signature; // the row now holds the panel, so it must be redrawn afterwards
  const finish = () => {
    editingSeatId = null;
    renderPeople(latestView);
  };
  const panel = document.createElement("div");
  panel.className = "person-block";
  panel.append(Object.assign(document.createElement("span"), { className: "person-meta", textContent: `Block ${person.name} for` }));
  for (const choice of BLOCK_CHOICES) {
    const button = Object.assign(document.createElement("button"), { type: "button", className: "text-button", textContent: choice.label });
    button.addEventListener("click", async () => {
      if (choice.minutes === null) {
        const confirmed = await confirmAction({
          title: `Ban ${person.name} for the rest of the session?`,
          body: "Their waiting songs are cleared.",
          confirmLabel: "Ban",
        });
        if (!confirmed) return;
      }
      const error = await send(`/api/host/people/${person.seatId}/ban`, "POST", choice.minutes === null ? {} : { minutes: choice.minutes });
      if (error) showPeopleMessage(error);
      finish();
    });
    panel.append(button);
  }
  const cancel = Object.assign(document.createElement("button"), { type: "button", className: "text-button", textContent: "Cancel" });
  cancel.addEventListener("click", finish);
  panel.append(cancel);
  row.replaceChildren(panel);
  panel.querySelector("button").focus();
}

function onBanClick(event) {
  const button = event.target.closest("button[data-action='unban']");
  if (button) unban(button.dataset.banId);
}

function startRename(row, person) {
  editingSeatId = person.seatId;
  delete row.dataset.signature; // the row now holds the form, so it must be redrawn afterwards
  const form = document.createElement("form");
  form.className = "person-rename";
  const input = Object.assign(document.createElement("input"), {
    className: "add-input",
    value: person.name,
    maxLength: 24,
    autocomplete: "off",
    spellcheck: false,
  });
  input.setAttribute("aria-label", `New name for ${person.name}`);
  const save = Object.assign(document.createElement("button"), { type: "submit", className: "add-button button-small", textContent: "Save" });
  form.append(input, save);
  row.replaceChildren(form);
  input.focus();
  input.select();

  const finish = () => {
    editingSeatId = null;
    renderPeople(latestView);
  };
  input.addEventListener("keydown", (event) => {
    if (event.key === "Escape") finish();
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const name = input.value.trim();
    if (!name || name === person.name) return finish();
    const error = await send(`/api/host/people/${person.seatId}/rename`, "POST", { name });
    if (error) {
      showPeopleMessage(error);
      input.focus();
      return;
    }
    finish();
  });
}

async function removePerson(person, action) {
  const confirmed = await confirmAction({
    title: `Remove ${person.name}?`,
    body: "Their songs stay queued, and they can join again with the code.",
    confirmLabel: "Remove",
  });
  if (!confirmed) return;
  const error = await send(`/api/host/people/${person.seatId}/${action}`, "POST");
  if (error) showPeopleMessage(error);
}

async function unban(banId) {
  const error = await send(`/api/host/bans/${banId}`, "DELETE");
  if (error) showPeopleMessage(error);
}

// Returns an error message to show, or null on success.
async function send(url, method, payload) {
  try {
    const response = await fetch(url, {
      method,
      headers: payload ? { "Content-Type": "application/json" } : undefined,
      body: payload ? JSON.stringify(payload) : undefined,
    });
    if (response.ok) {
      $("people-message").hidden = true;
      return null;
    }
    return (await response.json().catch(() => null))?.error ?? `That didn't work (${response.status}).`;
  } catch (error) {
    console.error(error);
    return "Couldn't reach the server.";
  }
}

function showPeopleMessage(text, element = $("people-message")) {
  element.textContent = text;
  element.dataset.tone = "error";
  element.hidden = false;
}
