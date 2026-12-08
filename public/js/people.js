// The deck's People panel: everyone seated, with rename, kick and ban, plus the banned list.
// The server pushes a fresh view on every change; this module only renders it and sends actions.

const $ = (id) => document.getElementById(id);

let latestView = { people: [], bans: [] };
// While the host is typing a new name, live updates are held back so the input isn't wiped.
let editingSeatId = null;

export function initPeople() {
  $("people-list").addEventListener("click", onPeopleClick);
  $("ban-list").addEventListener("click", onBanClick);
}

export function renderPeople(view) {
  latestView = view;
  if (editingSeatId) return;

  const { people, bans } = view;
  const online = people.filter((person) => person.online).length;
  $("people-count").textContent = people.length === 0 ? "nobody yet" : `${online} of ${people.length} online`;
  $("people-list").replaceChildren(...people.map(renderPersonRow));
  $("people-empty").hidden = people.length > 0;

  $("bans").hidden = bans.length === 0;
  $("ban-list").replaceChildren(...bans.map(renderBanRow));
}

function renderPersonRow(person) {
  const row = document.createElement("li");
  row.className = "person-row";
  row.dataset.online = String(person.online);
  row.dataset.seatId = person.seatId;

  const songs = person.queued === 1 ? "1 song" : `${person.queued} songs`;
  const details = [person.ip, person.via === "invite" ? "invite" : "code", songs].join(" · ");
  const text = document.createElement("div");
  text.className = "person-text";
  text.append(
    Object.assign(document.createElement("div"), { className: "invite-row-name", textContent: person.name }),
    Object.assign(document.createElement("div"), { className: "person-meta", textContent: person.device ?? "Unknown device" }),
    Object.assign(document.createElement("div"), { className: "person-meta", textContent: details }),
  );

  row.append(text, actionButton("Rename", "rename", person), actionButton("Kick", "kick", person), actionButton("Ban", "ban", person));
  return row;
}

function renderBanRow(ban) {
  const row = document.createElement("li");
  row.className = "person-row";
  const text = document.createElement("div");
  text.className = "person-text";
  text.append(
    Object.assign(document.createElement("div"), { className: "invite-row-name", textContent: ban.name }),
    Object.assign(document.createElement("div"), { className: "person-meta", textContent: ban.ip }),
  );
  const unban = actionButton("Unban", "unban", ban);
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

function onPeopleClick(event) {
  const button = event.target.closest("button[data-action]");
  const row = button?.closest(".person-row");
  const person = row && latestView.people.find((p) => p.seatId === row.dataset.seatId);
  if (!person) return;
  if (button.dataset.action === "rename") startRename(row, person);
  if (button.dataset.action === "kick") removePerson(person, "kick");
  if (button.dataset.action === "ban") removePerson(person, "ban");
}

function onBanClick(event) {
  const button = event.target.closest("button[data-action='unban']");
  if (button) unban(button.dataset.banId);
}

function startRename(row, person) {
  editingSeatId = person.seatId;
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
  const save = Object.assign(document.createElement("button"), { type: "submit", className: "text-button", textContent: "Save" });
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
  const question =
    action === "ban"
      ? `Ban ${person.name}? They're removed, their waiting songs are cleared, and they can't rejoin this session from this device or with their invite.`
      : `Remove ${person.name}? Their songs stay queued and they can join again with the code.`;
  if (!window.confirm(question)) return;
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

function showPeopleMessage(text) {
  const element = $("people-message");
  element.textContent = text;
  element.dataset.tone = "error";
  element.hidden = false;
}
