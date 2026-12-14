// The app's own confirm, notice and copy dialogs, in place of the browser's: they match the
// page, name the action on its button, and look the same in every browser.

let dialog = null;

function ensureDialog() {
  if (dialog) return dialog;
  dialog = document.createElement("dialog");
  dialog.className = "invite app-dialog";
  dialog.setAttribute("aria-labelledby", "app-dialog-title");
  dialog.setAttribute("aria-describedby", "app-dialog-body");
  dialog.innerHTML = `
    <form method="dialog">
      <p class="invite-title app-dialog-title" id="app-dialog-title"></p>
      <p class="app-dialog-body" id="app-dialog-body"></p>
      <div class="app-dialog-extra"></div>
      <div class="app-dialog-actions"></div>
    </form>`;
  document.body.append(dialog);
  return dialog;
}

/** Opens the dialog and resolves with the value of the button pressed; "" when dismissed with Escape. */
function openDialog({ title, body, buttons, extra = null }) {
  const box = ensureDialog();
  box.querySelector(".app-dialog-title").textContent = title;
  box.querySelector(".app-dialog-body").textContent = body;
  box.querySelector(".app-dialog-extra").replaceChildren(...(extra ? [extra] : []));
  box.querySelector(".app-dialog-actions").replaceChildren(
    ...buttons.map(({ label, value, primary }) =>
      Object.assign(document.createElement("button"), {
        className: primary ? "invite-button invite-button-primary" : "invite-button",
        value,
        textContent: label,
      }),
    ),
  );
  box.returnValue = "";
  return new Promise((resolve) => {
    box.addEventListener("close", () => resolve(box.returnValue), { once: true });
    box.showModal();
    // Cancel takes the focus, so Enter on a destructive question doesn't carry it out.
    box.querySelector('button[value="cancel"], button')?.focus();
  });
}

/** Asks before doing something that can't be undone. Resolves true only for the confirm button. */
export async function confirmAction({ title, body, confirmLabel }) {
  const answer = await openDialog({
    title,
    body,
    buttons: [
      { label: "Cancel", value: "cancel" },
      { label: confirmLabel, value: "confirm", primary: true },
    ],
  });
  return answer === "confirm";
}

export async function showNotice({ title, body }) {
  await openDialog({ title, body, buttons: [{ label: "OK", value: "ok", primary: true }] });
}

/** For when the clipboard refuses: the link, selected, ready to copy by hand. */
export async function showCopyLink(link) {
  const field = Object.assign(document.createElement("input"), { className: "app-dialog-field", value: link, readOnly: true });
  field.setAttribute("aria-label", "Link");
  field.addEventListener("focus", () => field.select());
  const shown = openDialog({
    title: "Copy this link",
    body: "This browser wouldn't copy it. Select the link and copy it yourself.",
    buttons: [{ label: "Done", value: "ok", primary: true }],
    extra: field,
  });
  field.focus();
  await shown;
}
