'use strict';

/**
 * Image uploads for the mobile app: profile photo (M-03b, M-14b) and community post image (M-12g).
 *
 *   POST /v1/uploads { purpose, contentType, data: <base64> }  →  { url }
 *   GET  /uploads/<folder>/<random>.<ext>                       (read-only static files, wired in src/app.js)
 *
 * Safety: only JPEG / PNG / WebP; the declared type must match the file's magic bytes; the stored name is random
 * (nothing from the client reaches the file system); size is capped by config.uploads.maxBytes.
 * To move to object storage later, replace `save` / `removeByUrl` / `serve` — callers only ever see the URL.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const config = require('../../config');
const { AppError, unprocessable } = require('../../shared/errors');
const { UPLOAD_PURPOSE } = require('../../shared/constants');
const logger = require('../../shared/logger');

const UPLOAD_DIR = path.join(__dirname, '..', '..', '..', 'storage', 'uploads');
const ROUTE_PATH = '/v1/uploads';

const FOLDERS = { [UPLOAD_PURPOSE.AVATAR]: 'avatars', [UPLOAD_PURPOSE.POST_IMAGE]: 'posts' };

const TYPES = {
  'image/jpeg': { ext: 'jpg', matches: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  'image/png': { ext: 'png', matches: (b) => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  'image/webp': { ext: 'webp', matches: (b) => b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' },
};
const CONTENT_TYPES = Object.keys(TYPES);

/** JSON body limit for the upload route: base64 is 4/3 of the file, plus room for the other fields. */
const jsonLimitBytes = () => Math.ceil((config.uploads.maxBytes * 4) / 3) + 4096;

const tooLarge = () => new AppError(413, 'FILE_TOO_LARGE', `The image is larger than ${Math.round((config.uploads.maxBytes / 1024 / 1024) * 10) / 10} MB`, { maxBytes: config.uploads.maxBytes });

function decode(data) {
  const base64 = data.replace(/^data:[^;,]+;base64,/, '').replace(/\s+/g, '');
  if (!base64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64) || base64.length % 4 !== 0) throw unprocessable('The image data is not valid base64', 'FILE_INVALID');
  return Buffer.from(base64, 'base64');
}

/** Validate and store one image; returns its public URL. */
async function save({ purpose, contentType, data }) {
  const type = TYPES[contentType];
  const folder = FOLDERS[purpose];
  if (!type || !folder) throw unprocessable('Unsupported image type', 'FILE_TYPE_NOT_ALLOWED');

  const buffer = decode(data);
  if (buffer.length > config.uploads.maxBytes) throw tooLarge();
  if (!type.matches(buffer)) throw unprocessable(`The file is not a valid ${contentType} image`, 'FILE_TYPE_MISMATCH', { contentType });

  const name = `${crypto.randomBytes(16).toString('hex')}.${type.ext}`;
  await fs.promises.mkdir(path.join(UPLOAD_DIR, folder), { recursive: true });
  await fs.promises.writeFile(path.join(UPLOAD_DIR, folder, name), buffer, { flag: 'wx' });
  return { url: `${config.uploads.publicBaseUrl}/${folder}/${name}`, contentType, bytes: buffer.length };
}

/** Absolute path of a file this service stored, or null when the URL is not one of ours. */
function localPath(url) {
  const prefix = `${config.uploads.publicBaseUrl}/`;
  if (typeof url !== 'string' || !url.startsWith(prefix)) return null;
  const match = /^(avatars|posts)\/([0-9a-f]{32}\.(?:jpg|png|webp))$/.exec(url.slice(prefix.length));
  return match ? path.join(UPLOAD_DIR, match[1], match[2]) : null;
}

/** Best-effort removal of a replaced / erased image. Ignores URLs that are not ours; never throws. */
async function removeByUrl(url) {
  const file = localPath(url);
  if (!file) return false;
  try {
    await fs.promises.unlink(file);
    return true;
  } catch (err) {
    if (err.code !== 'ENOENT') logger.warn({ err }, 'could not remove an uploaded file');
    return false;
  }
}

// ── Wiring used by src/app.js ───────────────────────────────
/** Read-only static files. Images are immutable (random names), so they can be cached for a long time. */
function serve() {
  return express.static(UPLOAD_DIR, {
    index: false,
    dotfiles: 'deny',
    fallthrough: true,
    immutable: true,
    maxAge: '30d',
    setHeaders(res) {
      // The admin console and the web app live on other origins and must be able to show these images.
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      res.setHeader('X-Content-Type-Options', 'nosniff');
    },
  });
}

/** Wrap the global JSON parser so the upload route can parse its own, larger body AFTER authentication. */
const exceptUploadRoute = (parser) => (req, res, next) => (req.path === ROUTE_PATH ? next() : parser(req, res, next));

/** Body parser for the upload route itself. */
const bodyParser = () => express.json({ limit: jsonLimitBytes() });

module.exports = { UPLOAD_DIR, CONTENT_TYPES, FOLDERS, save, localPath, removeByUrl, serve, exceptUploadRoute, bodyParser, jsonLimitBytes };
