const CODE_LENGTH = 6;

const form = document.getElementById("join-form");
const digits = [...document.querySelectorAll("#code .digit")];
const nameInput = document.getElementById("name");
const submitButton = form.querySelector(".submit");

function readCode() {
  return digits.map((input) => input.value).join("");
}

function refreshState() {
  for (const input of digits) input.classList.toggle("is-filled", input.value !== "");
  const ready = readCode().length === CODE_LENGTH && nameInput.value.trim() !== "";
  submitButton.disabled = !ready;
}

function fillFrom(startIndex, text) {
  const chars = text.replace(/\D/g, "").slice(0, CODE_LENGTH - startIndex);
  [...chars].forEach((char, offset) => {
    digits[startIndex + offset].value = char;
  });
  const next = Math.min(startIndex + chars.length, CODE_LENGTH - 1);
  (chars.length && startIndex + chars.length >= CODE_LENGTH ? nameInput : digits[next]).focus();
  refreshState();
}

digits.forEach((input, index) => {
  input.addEventListener("input", () => {
    const value = input.value;
    input.value = "";
    fillFrom(index, value);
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
    fillFrom(index, event.clipboardData.getData("text"));
  });

  input.addEventListener("focus", () => input.select());
});

const errorLine = document.getElementById("form-error");
const ROOM_URL = "/room.html";

function showError(message, { codeWasWrong = false } = {}) {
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
  event.preventDefault();
  clearError();
  submitButton.disabled = true;

  try {
    const response = await fetch("/api/join", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: readCode(), name: nameInput.value }),
    });
    if (response.ok) {
      location.replace(ROOM_URL);
      return;
    }
    const { error, reason } = await response.json();
    showError(error, { codeWasWrong: reason === "bad-code" });
  } catch {
    showError("Couldn't reach the host. Check you're on the same Wi-Fi.");
  }
  refreshState();
}

async function skipIfAlreadySeated() {
  const response = await fetch("/api/me");
  if (response.ok) location.replace(ROOM_URL);
}

form.addEventListener("submit", join);
form.addEventListener("input", clearError);
// Invite links carry the code (#code=123456), and personal invites also the name (&name=Kiran).
// The name is only a greeting: the server takes the real name from the personal code.
function prefillFromInviteLink() {
  const params = new URLSearchParams(location.hash.slice(1));
  const code = params.get("code");
  if (!code || !/^\d{6}$/.test(code)) return false;

  const invitedName = params.get("name")?.trim();
  if (invitedName) {
    nameInput.value = invitedName;
    nameInput.readOnly = true;
    document.querySelector(".title").replaceChildren("Welcome, ", Object.assign(document.createElement("em"), { textContent: `${invitedName}.` }));
    document.querySelector(".lede").textContent = "The host saved you a seat. Your code is filled in — just join.";
    document.querySelector('label[for="name"] .side').textContent = "from your invite";
  }

  fillFrom(0, code);
  if (invitedName) submitButton.focus();
  history.replaceState(null, "", location.pathname);
  return true;
}

nameInput.addEventListener("input", refreshState);
digits[0].focus();
// An invite link always shows the form, even on a seated device: it may be switching person.
if (!prefillFromInviteLink()) skipIfAlreadySeated().catch(() => {});
