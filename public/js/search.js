// Search-as-you-type for an add-track form. Choosing a result fills the field with the video's
// link and submits the page's own form, so adding follows exactly the same rules as pasting.

const DEBOUNCE_MS = 350;
const MIN_QUERY_LENGTH = 2;
const LINKISH = /youtu\.?be|youtube\.com|^https?:\/\/|^[A-Za-z0-9_-]{11}$/i;

export function looksLikeLink(text) {
  return LINKISH.test(text.trim());
}

/**
 * @param {{ form: HTMLFormElement, input: HTMLInputElement, queuedIds: () => Set<string> }} options
 */
export function attachSearch({ form, input, queuedIds }) {
  const list = document.createElement("ul");
  list.className = "search-results";
  list.id = `${input.id}-results`;
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", "Search results");
  list.hidden = true;
  form.querySelector(".add-row").after(list);

  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-controls", list.id);
  input.setAttribute("aria-expanded", "false");

  let results = [];
  let active = -1;
  let timer = null;
  let inflight = null;

  function close() {
    clearTimeout(timer);
    inflight?.abort();
    results = [];
    active = -1;
    list.hidden = true;
    list.replaceChildren();
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
  }

  function showNote(text) {
    list.replaceChildren(Object.assign(document.createElement("li"), { className: "search-note", textContent: text }));
    list.hidden = false;
    input.setAttribute("aria-expanded", "true");
  }

  function render() {
    const queued = queuedIds();
    list.replaceChildren(
      ...results.map((result, index) => {
        const inQueue = queued.has(result.videoId);
        const item = document.createElement("li");
        item.className = "search-result";
        item.id = `${list.id}-${index}`;
        item.setAttribute("role", "option");
        item.setAttribute("aria-selected", String(index === active));
        item.setAttribute("aria-disabled", String(inQueue));
        item.dataset.index = String(index);

        const thumb = Object.assign(document.createElement("img"), {
          className: "search-thumb",
          src: `https://i.ytimg.com/vi/${result.videoId}/default.jpg`,
          alt: "",
          loading: "lazy",
        });
        const text = document.createElement("div");
        text.className = "search-text";
        const meta = [result.channel, result.duration].filter(Boolean).join(" · ");
        text.append(
          Object.assign(document.createElement("div"), { className: "search-title", textContent: result.title }),
          Object.assign(document.createElement("div"), { className: "search-meta", textContent: meta }),
        );
        const action = Object.assign(document.createElement("span"), {
          className: "search-action",
          textContent: inQueue ? "In queue" : "Add",
        });
        item.append(thumb, text, action);
        return item;
      }),
    );
    list.hidden = false;
    input.setAttribute("aria-expanded", "true");
    if (active >= 0) input.setAttribute("aria-activedescendant", `${list.id}-${active}`);
    else input.removeAttribute("aria-activedescendant");
  }

  async function runSearch(query) {
    inflight?.abort();
    const controller = new AbortController();
    inflight = controller;
    showNote("Searching YouTube…");
    try {
      const response = await fetch(`/api/search?q=${encodeURIComponent(query)}`, { signal: controller.signal });
      const body = await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok) return showNote(body.error ?? "Search isn't working right now. Paste a YouTube link instead.");
      results = body.results;
      active = -1;
      if (results.length === 0) return showNote(`Nothing found for “${query}”.`);
      render();
    } catch (error) {
      if (error.name === "AbortError") return;
      console.error(error);
      showNote("Couldn't reach the host to search. Paste a YouTube link instead.");
    }
  }

  function pick(index) {
    const result = results[index];
    if (!result || queuedIds().has(result.videoId)) return;
    input.value = `https://www.youtube.com/watch?v=${result.videoId}`;
    close();
    // Deferred: Enter reaches here from inside a submit event, and browsers ignore a submit
    // requested while one is still being dispatched.
    setTimeout(() => form.requestSubmit(), 0);
  }

  input.addEventListener("input", () => {
    clearTimeout(timer);
    const query = input.value.trim();
    if (query.length < MIN_QUERY_LENGTH || looksLikeLink(query)) return close();
    timer = setTimeout(() => runSearch(query), DEBOUNCE_MS);
  });

  input.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !list.hidden) {
      event.preventDefault();
      close();
      return;
    }
    if (results.length === 0 || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
    event.preventDefault();
    const step = event.key === "ArrowDown" ? 1 : -1;
    active = (active + step + results.length) % results.length;
    render();
    document.getElementById(`${list.id}-${active}`)?.scrollIntoView({ block: "nearest" });
  });

  // Runs before the page's own submit handler: plain words search instead of failing as a link,
  // and Enter on a highlighted result adds that result.
  form.addEventListener(
    "submit",
    (event) => {
      const query = input.value.trim();
      if (looksLikeLink(query)) return close();
      event.preventDefault();
      event.stopImmediatePropagation();
      if (active >= 0) return pick(active);
      if (results.length > 0) return pick(results.findIndex((r) => !queuedIds().has(r.videoId)));
      if (query.length >= MIN_QUERY_LENGTH) runSearch(query);
    },
    true,
  );

  // mousedown, not click: it fires before the input's blur closes the list.
  list.addEventListener("mousedown", (event) => {
    const item = event.target.closest(".search-result");
    if (!item) return;
    event.preventDefault();
    pick(Number(item.dataset.index));
  });

  input.addEventListener("blur", () => setTimeout(close, 150));
}
