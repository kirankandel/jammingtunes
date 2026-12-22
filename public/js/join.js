import { attachThemeToggle } from "./theme-toggle.js";

const CODE_LENGTH = 6;
// Shared with room.js, which saves the name once the seat is confirmed.
const REMEMBERED_NAME_KEY = "jammingtunes.name";

const form = document.getElementById("join-form");
const digits = [...document.querySelectorAll("#code .digit")];
const nameInput = document.getElementById("name");
// Personal codes already carry a name, so it is asked for only once the shared code needs one.
const nameField = document.getElementById("name-field");
const lede = document.querySelector(".lede");
const submitButton = form.querySelector(".submit");

function readCode() {
  return digits.map((input) => input.value).join("");
}

function refreshState() {
  for (const input of digits) input.classList.toggle("is-filled", input.value !== "");
  const ready = readCode().length === CODE_LENGTH && (nameField.hidden || nameInput.value.trim() !== "");
  submitButton.disabled = !ready;
}

function fillFrom(startIndex, text) {
  const chars = text.replace(/\D/g, "").slice(0, CODE_LENGTH - startIndex);
  [...chars].forEach((char, offset) => {
    digits[startIndex + offset].value = char;
  });
  const next = Math.min(startIndex + chars.length, CODE_LENGTH - 1);
  const isComplete = chars.length > 0 && startIndex + chars.length >= CODE_LENGTH;
  (isComplete && !nameField.hidden ? nameInput : digits[next]).focus();
  refreshState();
}

// The last digit sends the code, once: after a wrong one, each correction would count as a guess.
let codeSent = false;

function typeCode(index, text) {
  fillFrom(index, text);
  if (codeSent || !nameField.hidden || readCode().length !== CODE_LENGTH) return;
  codeSent = true;
  join();
}

function askForName() {
  nameField.hidden = false;
  lede.textContent = "Now the name everyone will see next to your songs.";
  submitButton.textContent = "Ask to join";
  nameInput.focus();
}

digits.forEach((input, index) => {
  input.addEventListener("input", () => {
    const value = input.value;
    input.value = "";
    typeCode(index, value);
  });

  input.addEventListener("keydown", (event) => {
    if (event.key === "Backspace" && input.value === "" && index > 0) {
      digits[index - 1].value = "";
      digits[index - 1].focus();
      refreshState();
      event.preventDefault();
    } else if (event.key === "ArrowLeft" && index > 0) {
      digits[index - 1].focus();
    } else if (event.key === "ArrowRight" && index < CODE_LENGTH - 1) {
      digits[index + 1].focus();
    }
  });

  input.addEventListener("paste", (event) => {
    event.preventDefault();
    typeCode(index, event.clipboardData.getData("text"));
  });

  input.addEventListener("focus", () => input.select());
});

const errorLine = document.getElementById("form-error");
const ROOM_URL = "/room.html";

// A link to a poll (#poll=…) opens this page first; the poll goes along into the room once seated.
function enterRoom() {
  const pollId = new URLSearchParams(location.hash.slice(1)).get("poll");
  location.replace(pollId ? `${ROOM_URL}#poll=${encodeURIComponent(pollId)}` : ROOM_URL);
}

function showError(message, { codeWasWrong = false } = {}) {
  errorLine.dataset.tone = "error";
  errorLine.textContent = message;
  errorLine.hidden = false;
  if (!codeWasWrong) return;
  for (const input of digits) {
    input.classList.remove("is-wrong");
    void input.offsetWidth; // restart the nudge animation on repeated failures
    input.classList.add("is-wrong");
  }
}

function clearError() {
  errorLine.hidden = true;
  for (const input of digits) input.classList.remove("is-wrong");
}

async function join(event) {
  event?.preventDefault();
  clearError();
  submitButton.disabled = true;

  try {
    const response = await fetch("/api/join", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: readCode(), name: nameField.hidden ? "" : nameInput.value }),
    });
    if (response.status === 202) {
      const { requestId, name } = await response.json();
      waitForHost(requestId, name);
      return;
    }
    if (response.ok) {
      enterRoom();
      return;
    }
    const { error, reason } = await response.json();
    if (reason === "invalid-name" && nameField.hidden) {
      askForName();
      return refreshState();
    }
    showError(error, { codeWasWrong: reason === "bad-code" });
  } catch {
    showError("Couldn't reach the host. Check you're on the same Wi-Fi.");
  }
  refreshState();
}

// --- Waiting for the host's approval --------------------------------------------

const WAIT_POLL_MS = 2000;
const waitingPanel = document.getElementById("waiting");
let pendingRequestId = null;

function waitForHost(requestId, name) {
  pendingRequestId = requestId;
  document.getElementById("waiting-name").textContent = name;
  form.hidden = true;
  waitingPanel.hidden = false;
  setTimeout(pollRequest, WAIT_POLL_MS);
}

function stopWaiting(message) {
  pendingRequestId = null;
  waitingPanel.hidden = true;
  form.hidden = false;
  refreshState();
  if (message) showError(message);
}

async function pollRequest() {
  const requestId = pendingRequestId;
  if (!requestId) return;
  let answer;
  try {
    const response = await fetch(`/api/join/requests/${encodeURIComponent(requestId)}`);
    answer = await response.json();
  } catch (error) {
    // A blip on the Wi-Fi shouldn't end the wait; keep asking.
    console.warn("Couldn't check the join request:", error);
    if (pendingRequestId === requestId) setTimeout(pollRequest, WAIT_POLL_MS);
    return;
  }
  if (pendingRequestId !== requestId) return;

  if (answer.status === "waiting") return void setTimeout(pollRequest, WAIT_POLL_MS);
  if (answer.status === "approved") return enterRoom();
  if (answer.status === "declined") return stopWaiting("The host didn't let you in this time.");
  if (answer.status === "failed") return stopWaiting(answer.message);
  stopWaiting("Your request expired. Ask again when the host is at the deck.");
}

async function cancelWaiting() {
  const requestId = pendingRequestId;
  stopWaiting(null);
  try {
    await fetch(`/api/join/requests/${encodeURIComponent(requestId)}`, { method: "DELETE" });
  } catch (error) {
    console.warn("Couldn't withdraw the join request:", error);
  }
}

document.getElementById("waiting-cancel").addEventListener("click", cancelWaiting);

// Seated already, or a device that joined before (even in an earlier session): straight in.
// Anything else, including a device the host removed, gets the form.
async function skipIfAlreadySeated() {
  if ((await fetch("/api/me")).ok) return enterRoom();
  if ((await fetch("/api/rejoin", { method: "POST" })).ok) return enterRoom();
  // The room's QR filled in the code, so all that's left is a name.
  if (readCode().length === CODE_LENGTH) await join();
}

form.addEventListener("submit", join);
form.addEventListener("input", clearError);
// Invite links carry the code (#code=123456), and personal invites also the name (&name=Kiran).
// The name is only a greeting: the server takes the real name from the personal code.
function prefillFromInviteLink() {
  const params = new URLSearchParams(location.hash.slice(1));
  const code = params.get("code");
  if (!code || !/^\d{6}$/.test(code)) return false;
  clearError();

  const invitedName = params.get("name")?.trim();
  if (invitedName) {
    document.querySelector(".title").replaceChildren("Welcome, ", Object.assign(document.createElement("em"), { textContent: `${invitedName}.` }));
    lede.textContent = "The host saved you a seat. Your code is filled in — just join.";
    // A personal invite is the host's yes already.
    submitButton.textContent = "Join";
    document.getElementById("approval-note").hidden = true;
  }

  fillFrom(0, code);
  history.replaceState(null, "", location.pathname);
  if (invitedName) joinWithInvite(invitedName);
  return true;
}

async function isSeated() {
  try {
    return (await fetch("/api/me")).ok;
  } catch (error) {
    console.warn("Could not check for a seat, so asking before joining:", error);
    return true;
  }
}

// A personal invite has everything needed, so a new phone joins straight away. A phone already in
// the room asks first, so opening someone else's link doesn't silently switch who you are. If the
// join fails (revoked, or a new session), the form stays with the error, as if Join had been tapped.
async function joinWithInvite(invitedName) {
  if (await isSeated()) {
    lede.textContent = `This phone is already in the room. Tap Join to switch to ${invitedName}.`;
    submitButton.focus();
    return;
  }
  const welcome = lede.textContent;
  lede.textContent = `Joining as ${invitedName}…`;
  submitButton.disabled = true;
  await join();
  lede.textContent = welcome;
  submitButton.focus();
}

// Sent here by the room when a seat no longer exists, typically because the host started a new session.
const SEAT_NOTICES = {
  ended: "That session has ended. Ask the host for the new code.",
  removed: "The host removed you from the session.",
};

function explainEndedSeat() {
  const notice = SEAT_NOTICES[new URLSearchParams(location.search).get("seat")];
  if (!notice) return;
  errorLine.dataset.tone = "info";
  errorLine.textContent = notice;
  errorLine.hidden = false;
  history.replaceState(null, "", location.pathname + location.hash);
}

function prefillRememberedName() {
  try {
    const remembered = localStorage.getItem(REMEMBERED_NAME_KEY);
    if (remembered) nameInput.value = remembered;
  } catch (error) {
    console.warn("Could not read the remembered name:", error);
  }
}

nameInput.addEventListener("input", refreshState);
prefillRememberedName();
explainEndedSeat();
digits[0].focus();
// A personal invite always shows the form, even on a seated device: it may be switching person.
// The room's QR carries only the shared code, so a returning phone that scans it goes straight back in.
const isPersonalInvite = new URLSearchParams(location.hash.slice(1)).has("name");
prefillFromInviteLink();
if (!isPersonalInvite) skipIfAlreadySeated().catch(() => {});
// Opening an invite link while already on this page changes only the #part, which doesn't reload.
window.addEventListener("hashchange", prefillFromInviteLink);

attachThemeToggle(document.getElementById("theme-toggle"));
