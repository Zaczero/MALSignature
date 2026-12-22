import {
  cp,
  mkdir,
  readdir,
  readlink,
  rename,
  rm,
  stat,
  symlink,
} from "node:fs/promises";
import { basename, join, relative, resolve } from "node:path";
import {
  origin,
  pageSize,
  publicDirectory,
  stateDirectory,
} from "../src/config";
import { home, notFound, rankingPage, result } from "../src/pages";
import { rankingSearchIndexes } from "../src/ranking-search";
import { State } from "../src/state";
import { renderHeadersFile } from "../src/static";
import { buildAssets } from "./assets";

const retentionMs = 3 * 86_400_000;

/**
 * Carry assets and search indexes over from the preceding publication, because
 * cached pages and open tabs can still reference them. Age is judged per file:
 * copying resets directory times, so a directory would never expire.
 */
export async function retainRecentFiles(
  previous: string,
  staging: string,
  now = Date.now(),
) {
  for (const directory of ["assets", "ranking/search"]) {
    const entries = await readdir(join(previous, directory), {
      recursive: true,
      withFileTypes: true,
    }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return [];
    });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const source = join(entry.parentPath, entry.name);
      if (now - (await stat(source)).mtimeMs >= retentionMs) continue;
      const destination = join(staging, relative(previous, source));
      if (await Bun.file(destination).exists()) continue;
      await cp(source, destination, { preserveTimestamps: true });
    }
  }
}

export async function build() {
  const state = new State(stateDirectory);
  const ranking = state.ranking();
  state.close();
  const sites = resolve(".build/sites");
  const staging = join(sites, crypto.randomUUID());
  const link = `${publicDirectory}.pending-${crypto.randomUUID()}`;
  let published = false;
  try {
    await mkdir(join(staging, "assets"), { recursive: true });
    const { rewrite: assetPaths, faviconIco } = await buildAssets(
      join(staging, "assets"),
    );
    await Bun.write(join(staging, "favicon.ico"), faviconIco);
    const searchVersion = Bun.hash
      .xxHash3(JSON.stringify({ pageSize, entries: ranking.entries }))
      .toString(16);
    const searchPath = `/ranking/search/${searchVersion}/`;
    const built = await Bun.build({
      entrypoints: [resolve("web/client.ts"), resolve("web/site.css")],
      outdir: join(staging, "assets"),
      target: "browser",
      splitting: true,
      format: "esm",
      naming: {
        entry: "[name].[hash].[ext]",
        chunk: "chunk.[hash].[ext]",
        asset: "[name].[hash].[ext]",
      },
      sourcemap: "external",
      minify: true,
      define: {
        "process.env.NODE_ENV": '"production"',
        __SENTRY_DEBUG__: "false",
        __SENTRY_TRACING__: "false",
      },
      external: ["/assets/*"],
      plugins: [
        {
          name: "versioned-backgrounds",
          setup(builder) {
            builder.onLoad(
              { filter: /\/web\/site\.css$/ },
              async ({ path }) => ({
                contents: assetPaths(await Bun.file(path).text()),
                loader: "css",
              }),
            );
          },
        },
      ],
    });
    if (!built.success)
      throw new AggregateError(built.logs, "Frontend build failed");
    const script = built.outputs.find(
      (output) => output.kind === "entry-point" && output.path.endsWith(".js"),
    );
    const stylesheet = built.outputs.find((output) =>
      output.path.endsWith(".css"),
    );
    if (!script || !stylesheet)
      throw new Error("Frontend build did not emit its entry assets");
    await rm(".build/sourcemaps", { recursive: true, force: true });
    await mkdir(".build/sourcemaps", { recursive: true });
    for (const output of built.outputs) {
      if (output.path.endsWith(".map"))
        await rename(
          output.path,
          join(".build/sourcemaps", basename(output.path)),
        );
      else if (output.path.endsWith(".js"))
        await cp(output.path, join(".build/sourcemaps", basename(output.path)));
    }
    const ga = process.env.GOOGLE_ANALYTICS_ID || "";
    const release = process.env.SENTRY_RELEASE || "";
    const writePage = async (path: string, html: string) => {
      const destination = join(staging, path);
      await mkdir(resolve(destination, ".."), { recursive: true });
      await Bun.write(
        destination,
        assetPaths(html)
          .replace("/assets/client.js", `/assets/${basename(script.path)}`)
          .replace("/assets/site.css", `/assets/${basename(stylesheet.path)}`)
          .replace(
            "</head>",
            `<meta name="release" content="${Bun.escapeHTML(release)}"><meta name="ranking-index" content="${searchPath}"></head>`,
          ),
      );
    };
    await writePage("index.html", home(ga));
    await writePage("signature/index.html", result(ga));
    await writePage("404.html", notFound());
    const paths = ["/"];
    for (
      let page = 1;
      page <= Math.max(1, Math.ceil(ranking.entries.length / pageSize));
      page++
    ) {
      const path = page === 1 ? "/ranking/" : `/ranking/page/${page}/`;
      paths.push(path);
      await writePage(
        `${path.slice(1)}index.html`,
        rankingPage(ranking, page, ga),
      );
    }
    const searchDirectory = join(staging, searchPath);
    await mkdir(searchDirectory, { recursive: true });
    for (const [prefix, index] of rankingSearchIndexes(ranking)) {
      await Bun.write(
        join(searchDirectory, `${prefix}.json`),
        JSON.stringify(index),
      );
    }
    await Bun.write(
      join(staging, "robots.txt"),
      `User-agent: *\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n`,
    );
    await Bun.write(
      join(staging, "sitemap.xml"),
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${paths
        .filter((path) => !path.startsWith("/ranking/page/"))
        .map(
          (path) =>
            `<url><loc>${origin}${path}</loc>${path.startsWith("/ranking") ? `<lastmod>${ranking.updatedAt.slice(0, 10)}</lastmod>` : ""}</url>`,
        )
        .join("")}</urlset>`,
    );
    await retainRecentFiles(publicDirectory, staging);
    const emittedAssets = (await readdir(join(staging, "assets"))).filter(
      (file) => !file.endsWith(".map"),
    );
    await Bun.write(
      join(staging, "_headers"),
      renderHeadersFile(emittedAssets),
    );
    const previous = await readlink(publicDirectory).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
        return null;
      },
    );
    await symlink(staging, link);
    await rename(link, publicDirectory);
    published = true;
    if (previous?.startsWith(`${sites}/`))
      await rm(previous, { recursive: true, force: true });
    console.log(
      `Built ${paths.length + 1} pages and ${ranking.entries.length.toLocaleString("en")} ranking entries.`,
    );
  } finally {
    await rm(link, { force: true });
    if (!published) await rm(staging, { recursive: true, force: true });
  }
}
if (import.meta.main) await build();
