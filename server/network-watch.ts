// Laptops switch Wi-Fi mid-party. The join address in the QR code comes from this machine's
// network addresses, so they are re-read periodically and everyone is told when they change.

export const NETWORK_CHECK_MS = 10_000;

export class NetworkWatcher {
  #read: () => string[];
  #onChange: (urls: string[]) => void;
  #last: string;

  constructor(read: () => string[], onChange: (urls: string[]) => void) {
    this.#read = read;
    this.#onChange = onChange;
    this.#last = read().join(" ");
  }

  /** Re-reads the addresses; returns true and notifies if they changed since the last check. */
  check(): boolean {
    const urls = this.#read();
    const current = urls.join(" ");
    if (current === this.#last) return false;
    this.#last = current;
    this.#onChange(urls);
    return true;
  }

  start(): void {
    setInterval(() => this.check(), NETWORK_CHECK_MS).unref();
  }
}
