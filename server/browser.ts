// Opens a URL in the default browser. Failing to open is not fatal: the banner shows the address.
export function openInBrowser(url: string): void {
  const command =
    process.platform === "darwin"
      ? ["open", url]
      : process.platform === "win32"
        ? ["cmd", "/c", "start", "", url]
        : ["xdg-open", url];
  try {
    const child = Bun.spawn(command, { stdout: "ignore", stderr: "ignore" });
    child.exited.then((code) => {
      if (code !== 0) console.warn(`  Couldn't open the browser. Open ${url} yourself.`);
    });
  } catch {
    console.warn(`  Couldn't open the browser. Open ${url} yourself.`);
  }
}
