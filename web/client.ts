/** biome-ignore-all lint/style/noNonNullAssertion: Required elements and data attributes are owned by the shared page templates. */
import type { RankingSearchIndex } from "../src/ranking-search";

type AnalyticsWindow = Window & {
  dataLayer?: unknown[];
  gtag?: (...args: unknown[]) => void;
};
const analytics = window as AnalyticsWindow;
let monitoring: typeof import("./monitoring") | undefined;
if (location.hostname === "malsignature.com") {
  const loadMonitoring = () => {
    void import("./monitoring")
      .then((module) => {
        monitoring = module;
      })
      .catch(() => {});
  };
  if (typeof window.requestIdleCallback === "function") {
    window.requestIdleCallback(loadMonitoring, { timeout: 5000 });
  } else {
    setTimeout(loadMonitoring, 1000);
  }
}

function announce(message: string) {
  const region = document.querySelector("#announcement");
  if (region) region.textContent = message;
}
function event(name: string, details: Record<string, string> = {}) {
  analytics.gtag?.("event", name, details);
}
function pageView() {
  analytics.gtag?.("event", "page_view", {
    page_location: location.origin + location.pathname,
    page_title: document.title,
  });
}

const measurementId = document.querySelector<HTMLMetaElement>(
  'meta[name="analytics-id"]',
)?.content;
if (measurementId && location.hostname === "malsignature.com") {
  analytics.dataLayer = [];
  analytics.gtag = function () {
    // biome-ignore lint/complexity/noArguments: Google tag commands use the native Arguments object.
    analytics.dataLayer?.push(arguments);
  };
  analytics.gtag("js", new Date());
  analytics.gtag("config", measurementId, { send_page_view: false });
  const script = document.createElement("script");
  script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(measurementId)}`;
  script.async = true;
  document.head.append(script);
  pageView();
}

/**
 * Read a complete response, or null when the connection fails, times out or is aborted.
 * Those come from the visitor's network: explain them rather than report them as defects.
 */
async function load(url: string, init?: RequestInit) {
  try {
    const response = await fetch(url, init);
    return { response, body: await response.text() };
  } catch {
    return null;
  }
}

let navigation: AbortController | undefined;
history.scrollRestoration = "manual";
document.addEventListener("scrollend", () => {
  history.replaceState({ ...history.state, scrollY: window.scrollY }, "");
});

async function navigate(href: string, push = true) {
  navigation?.abort();
  const controller = new AbortController();
  navigation = controller;
  const previousY = history.state?.scrollY || 0;
  try {
    const targetUrl = new URL(href, location.href);
    const fetchUrl =
      targetUrl.pathname === "/signature/" ? targetUrl.pathname : href;
    const page = await load(fetchUrl, { signal: controller.signal });
    if (controller.signal.aborted) return;
    if (
      !page?.response.ok ||
      !page.response.headers.get("content-type")?.includes("text/html")
    ) {
      location.assign(href);
      return;
    }
    const documentNext = new DOMParser().parseFromString(
      page.body,
      "text/html",
    );
    const nextMain = documentNext.querySelector("main");
    if (!nextMain) {
      location.assign(href);
      return;
    }
    const rankingNavigation = Boolean(
      document.querySelector(".ranking-panel") &&
        nextMain.querySelector(".ranking-panel"),
    );
    const reducedMotion = matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    if (push) {
      history.replaceState({ ...history.state, scrollY: window.scrollY }, "");
      history.pushState({ scrollY: window.scrollY }, "", href);
    }
    const update = () => {
      if (controller.signal.aborted) return;
      document.querySelector("main")?.replaceWith(nextMain);
      document.title = documentNext.title;
      for (const selector of [
        'link[rel="canonical"]',
        'meta[name="description"]',
        'meta[name="robots"]',
        'meta[name="ranking-index"]',
        'meta[property^="og:"]',
      ]) {
        document.querySelectorAll(selector).forEach((element) => {
          element.remove();
        });
        for (const element of documentNext.querySelectorAll(selector))
          document.head.append(element.cloneNode(true));
      }
      for (const anchor of document.querySelectorAll<HTMLAnchorElement>(
        ".site-header nav a",
      )) {
        if (
          documentNext.querySelector(
            `.site-header nav a[href="${anchor.getAttribute("href")}"][aria-current]`,
          )
        ) {
          anchor.setAttribute("aria-current", "page");
        } else {
          anchor.removeAttribute("aria-current");
        }
      }
      initializeResult();
      const heading = document.querySelector<HTMLElement>("h1");
      heading?.setAttribute("tabindex", "-1");
      heading?.focus({ preventScroll: true });
      if (!push) {
        window.scrollTo({ top: previousY, behavior: "instant" });
      } else if (rankingNavigation) {
        const behavior = reducedMotion ? "instant" : "smooth";
        if (!scrollToUser(behavior))
          nextMain
            .querySelector(".ranking-panel")!
            .scrollIntoView({ block: "start", behavior });
      } else {
        window.scrollTo({ top: 0, behavior: "instant" });
        scrollToUser();
      }
    };
    if (document.startViewTransition && !rankingNavigation && !reducedMotion) {
      const transition = document.startViewTransition(update);
      // A newer navigation can skip the animation without cancelling its update.
      await Promise.all([
        transition.ready.catch(() => {}),
        transition.updateCallbackDone,
        transition.finished,
      ]);
    } else update();
    if (controller.signal.aborted) return;
    announce(document.title);
    pageView();
  } catch (error) {
    if (controller.signal.aborted) return;
    monitoring?.reportError(error);
    location.assign(href);
  }
}

window.addEventListener("popstate", () => {
  void navigate(location.href, false);
});
document.addEventListener("click", (event) => {
  if (!(event.target instanceof Element)) return;
  const anchor = event.target.closest<HTMLAnchorElement>("a[href]");
  if (
    !anchor ||
    anchor.target ||
    anchor.hasAttribute("download") ||
    event.button ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  )
    return;
  const url = new URL(anchor.href);
  if (
    url.origin !== location.origin ||
    url.search.startsWith("?/view") ||
    url.pathname.startsWith("/assets/")
  )
    return;
  if (url.pathname === location.pathname && url.hash) return;
  if (
    url.pathname !== "/" &&
    !url.pathname.startsWith("/ranking/") &&
    url.pathname !== "/signature/"
  )
    return;
  event.preventDefault();
  if (url.href === location.href) return;
  void navigate(url.href);
});

document.addEventListener("submit", (event) => {
  const form = event.target as HTMLFormElement;
  if (form.id === "generate-form") {
    event.preventDefault();
    void generate(form);
  } else if (form.id === "search-form") {
    event.preventDefault();
    void search(form);
  }
});

function clearError(form: HTMLFormElement) {
  form.querySelector(".form-error")?.replaceChildren();
  form.querySelector("[aria-invalid]")?.removeAttribute("aria-invalid");
}
// An error describes the submitted name, so it goes as soon as the name changes.
document.addEventListener("input", (event) => {
  const { form } = event.target as HTMLInputElement;
  if (form) clearError(form);
});

async function generate(form: HTMLFormElement) {
  const button = form.querySelector<HTMLButtonElement>(
    'button[type="submit"]',
  )!;
  const label = button.querySelector("span")!;
  const input = form.querySelector<HTMLInputElement>("#username")!;
  const errorBox = form.querySelector<HTMLElement>("#form-error")!;
  clearError(form);
  button.disabled = true;
  label.textContent = "Making it yours…";
  form.setAttribute("aria-busy", "true");
  announce("Fetching your profile and making both signatures.");
  try {
    const reply = await load("/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: input.value.trim() }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!reply) {
      errorBox.textContent =
        "The connection was interrupted. Please try again.";
      return;
    }
    const { response, body } = reply;
    // Cloudflare answers rate limits and origin restarts with its own HTML pages.
    const data: { username?: string; error?: string } = response.headers
      .get("content-type")
      ?.includes("application/json")
      ? JSON.parse(body)
      : {};
    if (!response.ok || !data.username) {
      errorBox.textContent =
        data.error ||
        (response.status === 429
          ? "That’s a lot of tries at once. Please wait a few seconds and try again."
          : "MALSignature is briefly unavailable. Please try again in a moment.");
      const retryAfter = Number(response.headers.get("Retry-After"));
      if (retryAfter > 0) {
        const retryTime = new Date(Date.now() + retryAfter * 1000);
        errorBox.textContent += ` Next check: ${retryTime.toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}.`;
      }
      if ([400, 404, 410, 422].includes(response.status))
        input.setAttribute("aria-invalid", "true");
      return;
    }
    event("signature_generated");
    if (form.isConnected)
      await navigate(
        `/signature/?username=${encodeURIComponent(data.username)}&style=normal`,
      );
  } catch (error) {
    errorBox.textContent = "We couldn’t make your signature. Please try again.";
    monitoring?.reportError(error);
  } finally {
    button.disabled = false;
    label.textContent = "Generate my signature";
    form.removeAttribute("aria-busy");
  }
}

function initializeResult() {
  if (location.pathname !== "/signature/") return;
  const username = new URLSearchParams(location.search).get("username");
  if (!username) return;
  const style =
    new URLSearchParams(location.search).get("style") === "small"
      ? "small"
      : "normal";
  const imagePath = `/?/view?username=${encodeURIComponent(username)}&style=${style}`;
  const imageUrl = `https://malsignature.com${imagePath}`;
  const preview = document.querySelector("#result-preview")!;
  const image = document.createElement("img");
  const height = style === "small" ? 63 : 135;
  image.src = imagePath;
  image.width = 400;
  image.height = height;
  image.alt = `${username}’s ${style === "small" ? "compact" : "normal"} MyAnimeList signature`;
  image.addEventListener("error", () => {
    const note = document.createElement("p");
    note.textContent =
      "The signature isn’t available yet. Go back to the generator and try again.";
    preview.replaceChildren(note);
  });
  preview.replaceChildren(image);
  const strong = (text: string) => {
    const element = document.createElement("strong");
    element.textContent = text;
    return element;
  };
  document
    .querySelector("#result-description")!
    .replaceChildren(
      "Made for ",
      strong(username),
      ". Ready for wherever you call home.",
    );
  document
    .querySelector("#result-size")!
    .replaceChildren(
      strong(style === "small" ? "Compact" : "Normal"),
      ` · 400 × ${height} pixels · PNG`,
    );
  const values = {
    url: imageUrl,
    bbcode: `[URL="https://malsignature.com/"][IMG]${imageUrl}[/IMG][/URL]`,
    html: `<a href="https://malsignature.com/"><img src="${imageUrl.replaceAll("&", "&amp;")}" alt="${username.replaceAll('"', "&quot;")}’s MyAnimeList signature"></a>`,
  };
  for (const [key, value] of Object.entries(values))
    document.querySelector<HTMLInputElement>(`#embed-${key}`)!.value = value;
  for (const button of document.querySelectorAll<HTMLButtonElement>(
    "[data-style]",
  )) {
    button.setAttribute("aria-pressed", String(button.dataset.style === style));
  }
}

document.addEventListener("click", async (click) => {
  const target = click.target;
  if (!(target instanceof Element)) return;
  const style = target.closest<HTMLButtonElement>("[data-style]");
  if (style && style.getAttribute("aria-pressed") !== "true") {
    const url = new URL(location.href);
    url.searchParams.set("style", style.dataset.style!);
    history.replaceState(history.state, "", url);
    initializeResult();
    announce(`${style.textContent} signature selected.`);
  }
  const copy = target.closest<HTMLButtonElement>("[data-copy]");
  if (copy) {
    const input = document.querySelector<HTMLInputElement>(
      `#embed-${copy.dataset.copy}`,
    )!;
    try {
      await navigator.clipboard.writeText(input.value);
      announce(`${copy.getAttribute("aria-label")} copied.`);
      const span = copy.querySelector("span")!;
      span.textContent = "Copied";
      copy.dataset.copied = "";
      setTimeout(() => {
        span.textContent = "Copy";
        delete copy.dataset.copied;
      }, 2000);
      event("embed_copied", { format: copy.dataset.copy! });
    } catch {
      input.focus();
      input.select();
      announce(
        "Copy is unavailable. The code is selected; use your device’s copy command.",
      );
    }
  }
});

/** Find a username in one search index: undefined when absent, null when the connection fails. */
async function findRanked(directory: string, query: string) {
  const index = await load(
    `${directory}${encodeURIComponent(query.slice(0, 2))}.json`,
  );
  if (!index) return null;
  if (index.response.status === 404) return undefined;
  if (!index.response.ok) throw new Error("Ranking unavailable");
  const data: RankingSearchIndex = JSON.parse(index.body);
  const entry = data.entries.find(
    ([username]) => username.toLowerCase() === query,
  );
  if (!entry) return undefined;
  const [username, rank] = entry;
  return { username, rank, page: Math.ceil(rank / data.pageSize) };
}

/** Read which search index the site uses now, or null when the connection fails. */
async function currentRankingIndex() {
  const page = await load("/ranking/", { cache: "no-cache" });
  if (!page) return null;
  if (!page.response.ok) throw new Error("Ranking unavailable");
  return new DOMParser()
    .parseFromString(page.body, "text/html")
    .querySelector<HTMLMetaElement>('meta[name="ranking-index"]')!.content;
}

async function search(form: HTMLFormElement) {
  const input = form.querySelector<HTMLInputElement>("input")!;
  const query = input.value.trim().toLowerCase();
  const errorBox = document.querySelector("#search-message")!;
  const explain = (text: string, invalid: boolean) => {
    // Editing the name withdraws the question, so a late answer no longer applies.
    if (input.value.trim().toLowerCase() !== query) return;
    errorBox.textContent = text;
    if (invalid) input.setAttribute("aria-invalid", "true");
  };
  clearError(form);
  if (!query) {
    input.focus();
    return;
  }
  const notFound = "Not ranked yet. New signatures appear daily.";
  const unavailable = "Couldn’t load the ranking. Please try again.";
  if (!/^[a-z0-9_-]{1,32}$/.test(query)) {
    explain(notFound, true);
    return;
  }
  form.setAttribute("aria-busy", "true");
  announce("Finding your place…");
  try {
    const known = document.querySelector<HTMLMetaElement>(
      'meta[name="ranking-index"]',
    )!;
    let found = await findRanked(known.content, query);
    if (!form.isConnected) return;
    if (found === undefined) {
      // An open tab can outlive its index, which is replaced daily and later deleted.
      const current = await currentRankingIndex();
      if (current === null) found = null;
      else if (current !== known.content) {
        known.content = current;
        found = await findRanked(current, query);
      }
      if (!form.isConnected) return;
    }
    if (found === null) {
      explain(unavailable, false);
      return;
    }
    if (found === undefined) {
      explain(notFound, true);
      return;
    }
    const { username, rank, page } = found;
    const path = page === 1 ? "/ranking/" : `/ranking/page/${page}/`;
    await navigate(`${path}#user-${encodeURIComponent(query)}`);
    announce(`Found ${username} at rank ${rank}.`);
  } catch (error) {
    explain(unavailable, false);
    monitoring?.reportError(error);
  } finally {
    form.removeAttribute("aria-busy");
  }
}

function scrollToUser(behavior: ScrollBehavior = "instant") {
  if (!location.hash.startsWith("#user-")) return false;
  const row = document.getElementById(
    decodeURIComponent(location.hash.slice(1)),
  );
  if (row) {
    const bounds = row.getBoundingClientRect();
    const highlight = () => {
      if (row.isConnected) row.classList.add("search-match");
    };
    if (
      behavior === "smooth" &&
      (bounds.bottom <= 0 || bounds.top >= window.innerHeight)
    ) {
      document.addEventListener("scrollend", highlight, {
        once: true,
        signal: navigation?.signal,
      });
    } else highlight();
    row.scrollIntoView({ block: "center", behavior });
    row.querySelector<HTMLAnchorElement>("a")?.focus({ preventScroll: true });
    return true;
  }
  return false;
}
initializeResult();
scrollToUser();
