// The dark mode switch is <manhole-toggle>, from the npm package of that name. It shows, changes and
// remembers the mode; the page starts in the right one already (theme-start.js).
import "../vendor/manhole-toggle.js";

const deviceDark = matchMedia("(prefers-color-scheme: dark)");

/** @param {HTMLElement} toggle */
export function attachThemeToggle(toggle) {
  // Choosing what the device already uses goes back to following the device.
  toggle.addEventListener("themechange", ({ detail }) => {
    if (detail.theme !== (deviceDark.matches ? "dark" : "light")) return;
    try {
      localStorage.removeItem(toggle.getAttribute("storage-key"));
    } catch (error) {
      console.warn("Could not forget the colour mode:", error);
    }
  });
}
