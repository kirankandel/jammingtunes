// Runs in the page head, before anything is drawn, so a page never flashes the wrong mode.
// theme-toggle.js, which shares this storage key, takes over once the page has loaded.
(() => {
  let saved = null;
  try {
    saved = localStorage.getItem("jammingtunes.theme");
  } catch {
    // Storage is blocked: follow the device.
  }
  const devicePrefersDark = matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.dataset.theme = saved ?? (devicePrefersDark ? "dark" : "light");
})();
