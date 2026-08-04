"use strict";

const express = require("express");
const fs = require("node:fs");
const path = require("node:path");

const app = express();
const port = parsePositiveInteger(process.env.PORT, 8080);
const mediaRoot = path.resolve(
  process.cwd(),
  process.env.MEDIA_ROOT || "media",
);
let mediaRootReal;
const cacheTtlMs = parseNonNegativeInteger(
  process.env.MEDIA_CACHE_TTL_MS,
  5_000,
);

const videoExtensions = new Set([".mp4", ".webm", ".ogg", ".mov", ".m4v"]);
const imageExtensions = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".gif",
  ".bmp",
  ".svg",
  ".ico",
]);

const mimeTypes = new Map([
  [".mp4", "video/mp4"],
  [".webm", "video/webm"],
  [".ogg", "video/ogg"],
  [".mov", "video/quicktime"],
  [".m4v", "video/x-m4v"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".png", "image/png"],
  [".webp", "image/webp"],
  [".gif", "image/gif"],
  [".bmp", "image/bmp"],
  [".svg", "image/svg+xml"],
  [".ico", "image/x-icon"],
]);

let catalogCache = {
  expiresAt: 0,
  videos: [],
  images: [],
};
let lastSelectedVideo = null;
let lastSelectedImage = null;

function parsePositiveInteger(value, fallback) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function parseNonNegativeInteger(value, fallback) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

function extensionOf(filePath) {
  return path.extname(filePath).toLowerCase();
}

function mimeTypeOf(filePath) {
  return mimeTypes.get(extensionOf(filePath)) || "application/octet-stream";
}

async function scanDirectory(directory, catalog) {
  let entries;

  try {
    entries = await fs.promises.readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "EACCES") return;
    throw error;
  }

  await Promise.all(
    entries.map(async (entry) => {
      const entryPath = path.join(directory, entry.name);

      if (entry.isDirectory()) {
        await scanDirectory(entryPath, catalog);
        return;
      }

      if (!entry.isFile()) return;

      const extension = extensionOf(entry.name);
      if (videoExtensions.has(extension)) catalog.videos.push(entryPath);
      if (imageExtensions.has(extension)) catalog.images.push(entryPath);
    }),
  );
}

async function getCatalog() {
  if (Date.now() < catalogCache.expiresAt) return catalogCache;

  const catalog = { videos: [], images: [] };
  await scanDirectory(mediaRoot, catalog);
  catalog.videos.sort();
  catalog.images.sort();

  catalogCache = {
    ...catalog,
    expiresAt: Date.now() + cacheTtlMs,
  };

  return catalogCache;
}

function pickRandomDifferent(files, previousFile) {
  if (files.length === 0) return null;
  if (files.length === 1) return files[0];

  const candidates = files.filter((file) => file !== previousFile);
  return candidates[Math.floor(Math.random() * candidates.length)];
}

function encodeFileToken(filePath) {
  const relativePath = path.relative(mediaRoot, filePath);
  return Buffer.from(relativePath, "utf8").toString("base64url");
}

function resolveFileToken(token, allowedExtensions) {
  let relativePath;

  try {
    relativePath = Buffer.from(token, "base64url").toString("utf8");
  } catch {
    return null;
  }

  if (!relativePath || path.isAbsolute(relativePath)) return null;

  const requestedPath = path.resolve(mediaRoot, relativePath);
  const relativeCheck = path.relative(mediaRoot, requestedPath);

  if (
    relativeCheck.startsWith("..") ||
    path.isAbsolute(relativeCheck) ||
    !allowedExtensions.has(extensionOf(requestedPath))
  ) {
    return null;
  }

  try {
    const realPath = fs.realpathSync.native(requestedPath);
    const realCheck = path.relative(mediaRootReal, realPath);

    if (realCheck.startsWith("..") || path.isAbsolute(realCheck)) return null;
    return realPath;
  } catch {
    return null;
  }
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function renderPage({ kind, source, filename }) {
  const mediaElement =
    kind === "video"
      ? `<video src="${source}" controls autoplay playsinline></video>`
      : `<img src="${source}" alt="${escapeHtml(filename)}">`;

  return `<!doctype html>
<html lang="es">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${escapeHtml(filename)}</title>
    <style>
      :root { color-scheme: dark; }
      * { box-sizing: border-box; }
      html, body { width: 100%; height: 100%; margin: 0; background: #050505; }
      body { display: grid; place-items: center; overflow: hidden; }
      video, img { display: block; width: 100%; height: 100%; object-fit: contain; }
      .empty { max-width: 42rem; padding: 2rem; font: 1rem/1.5 system-ui; text-align: center; }
    </style>
  </head>
  <body>${mediaElement}</body>
</html>`;
}

function renderEmptyPage(message) {
  return `<!doctype html>
<html lang="es">
  <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Sin archivos</title></head>
  <body style="color:#eee;background:#111"><main class="empty"><h1>Sin archivos multimedia</h1><p>${escapeHtml(message)}</p></main></body>
</html>`;
}

app.disable("x-powered-by");

app.get("/", async (req, res, next) => {
  try {
    const { videos } = await getCatalog();
    const selected = pickRandomDifferent(videos, lastSelectedVideo);

    res.set("Cache-Control", "no-store");

    if (!selected) {
      return res.status(404).json({
        type: "video",
        hash: null,
        error: "No se encontraron videos.",
      });
    }

    lastSelectedVideo = selected;

    return res.json({
      type: "video",
      hash: encodeFileToken(selected),
    });
  } catch (error) {
    return next(error);
  }
});

app.get("/video", async (req, res, next) => {
  try {
    const { videos } = await getCatalog();
    const selected = pickRandomDifferent(videos, lastSelectedVideo);

    res.set("Cache-Control", "no-store");

    if (!selected) {
      return res
        .status(404)
        .type("html")
        .send(renderEmptyPage(`Agrega videos dentro de ${mediaRoot}`));
    }

    lastSelectedVideo = selected;
    const token = encodeFileToken(selected);

    return res.type("html").send(
      renderPage({
        kind: "video",
        source: `/stream/video/${token}`,
        filename: path.basename(selected),
      }),
    );
  } catch (error) {
    return next(error);
  }
});

app.get("/imagen", async (req, res, next) => {
  try {
    const { images } = await getCatalog();
    const selected = pickRandomDifferent(images, lastSelectedImage);

    res.set("Cache-Control", "no-store");

    if (!selected) {
      return res
        .status(404)
        .type("html")
        .send(renderEmptyPage(`Agrega imágenes dentro de ${mediaRoot}`));
    }

    lastSelectedImage = selected;
    const token = encodeFileToken(selected);

    return res.type("html").send(
      renderPage({
        kind: "image",
        source: `/stream/image/${token}`,
        filename: path.basename(selected),
      }),
    );
  } catch (error) {
    return next(error);
  }
});

app.get("/stream/image/:token", async (req, res, next) => {
  const filePath = resolveFileToken(req.params.token, imageExtensions);
  if (!filePath) return res.status(400).send("Archivo inválido.");

  try {
    const stat = await fs.promises.stat(filePath);
    if (!stat.isFile()) return res.status(404).send("Archivo no encontrado.");

    res.set({
      "Content-Type": mimeTypeOf(filePath),
      "Content-Length": stat.size,
      "Cache-Control": "private, max-age=300",
      "X-Content-Type-Options": "nosniff",
    });

    return pipeFile(filePath, {}, res, next);
  } catch (error) {
    if (error.code === "ENOENT") return res.status(404).send("Archivo no encontrado.");
    return next(error);
  }
});

app.get("/stream/video/:token", async (req, res, next) => {
  const filePath = resolveFileToken(req.params.token, videoExtensions);
  if (!filePath) return res.status(400).send("Archivo inválido.");

  try {
    const stat = await fs.promises.stat(filePath);
    if (!stat.isFile()) return res.status(404).send("Archivo no encontrado.");

    const fileSize = stat.size;
    const parsedRange = parseRange(req.headers.range, fileSize);

    res.set({
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, max-age=300",
      "Content-Type": mimeTypeOf(filePath),
      "X-Content-Type-Options": "nosniff",
    });

    if (parsedRange === "invalid") {
      return res.status(416).set("Content-Range", `bytes */${fileSize}`).end();
    }

    if (!parsedRange) {
      res.status(200).set("Content-Length", fileSize);
      return pipeFile(filePath, {}, res, next);
    }

    const { start, end } = parsedRange;
    res.status(206).set({
      "Content-Range": `bytes ${start}-${end}/${fileSize}`,
      "Content-Length": end - start + 1,
    });

    return pipeFile(filePath, { start, end }, res, next);
  } catch (error) {
    if (error.code === "ENOENT") return res.status(404).send("Archivo no encontrado.");
    return next(error);
  }
});

function parseRange(rangeHeader, fileSize) {
  if (!rangeHeader) return null;

  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
  if (!match || fileSize <= 0) return "invalid";

  let start;
  let end;

  if (match[1] === "") {
    const suffixLength = Number(match[2]);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) return "invalid";
    start = Math.max(fileSize - suffixLength, 0);
    end = fileSize - 1;
  } else {
    start = Number(match[1]);
    end = match[2] === "" ? fileSize - 1 : Number(match[2]);
  }

  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    end < start ||
    start >= fileSize
  ) {
    return "invalid";
  }

  return { start, end: Math.min(end, fileSize - 1) };
}

function pipeFile(filePath, options, res, next) {
  const stream = fs.createReadStream(filePath, options);
  stream.on("error", (error) => {
    if (!res.headersSent) next(error);
    else res.destroy(error);
  });
  stream.pipe(res);
}

app.use((error, req, res, next) => {
  console.error(error);
  if (!res.headersSent) res.status(500).send("Error al transmitir el archivo.");
});

fs.mkdirSync(mediaRoot, { recursive: true });
mediaRootReal = fs.realpathSync.native(mediaRoot);

const server = app.listen(port, () => {
  console.log(`Servidor multimedia: http://localhost:${port}`);
  console.log(`Descriptor aleatorio: http://localhost:${port}/`);
  console.log(`Videos aleatorios:    http://localhost:${port}/video`);
  console.log(`Imágenes aleatorias: http://localhost:${port}/imagen`);
  console.log(`Carpeta multimedia:  ${mediaRoot}`);
});

function shutdown(signal) {
  console.log(`\n${signal}: cerrando servidor...`);
  server.close((error) => {
    if (error) {
      console.error(error);
      process.exitCode = 1;
    }
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
