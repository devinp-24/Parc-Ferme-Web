#!/usr/bin/env node
// npm run data          sync whatever is stale, then lay the site's data and photos out
// npm run data -- --full   re-read every source from scratch
//
// This is the whole "backend" of the public site, run once a day by
// .github/workflows/daily.yml (and by you, locally, before `npm run dev`).
//
//   pipeline/data/            the sync's working files and the photo cache.
//                             CI keeps this between runs, so a normal day
//                             downloads one gt7info tarball and nothing else.
//   app/public/data/          catalogue.json + history.json, served as-is
//   app/public/img/           resized WebP photos and monochrome logos
//
// Vite copies app/public/ into dist/ on build, so the deployed site is plain
// files: nothing runs when someone opens the page.
//
// Exit codes: 0 = ok, 1 = failed (the live site keeps the previous build).
// Prints `changed=true|false` to $GITHUB_OUTPUT when run in Actions.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSyncer, writeJsonAtomic } from '../pipeline/sync/index.mjs';
import { createImageService, PHOTO_WIDTHS } from '../pipeline/images.mjs';
import { mapPool } from '../pipeline/http.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const DATA_DIR = process.env.PARC_DATA_DIR ? path.resolve(process.env.PARC_DATA_DIR) : path.join(root, 'pipeline/data');
const PUBLIC_DIR = path.join(root, 'app/public');
const full = process.argv.includes('--full');
const skipPhotos = process.argv.includes('--no-photos');

// If the priced share of the catalogue falls by more than this many cars, a
// source was probably unreachable. Better to keep yesterday's site than to
// publish a catalogue full of "unpriced".
const MAX_PRICE_LOSS = 15;

const log = (line) => line && console.log(`· ${line}`);
const readJson = async (file) => {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    return null;
  }
};
const pricedCount = (cat) => (cat ? cat.cars.filter((c) => Number.isFinite(c.price)).length : 0);

async function setOutput(name, value) {
  if (!process.env.GITHUB_OUTPUT) return;
  await fs.appendFile(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
}

async function main() {
  const syncer = createSyncer(DATA_DIR);
  const before = await readJson(syncer.paths.catalogue);

  // 1. Sync ---------------------------------------------------------------
  const result = await syncer.run({ full, force: full, log });
  if (result.changed) {
    console.log(`Catalogue rebuilt in ${result.seconds}s: ${result.cars} cars, dealership stock for ${result.dealershipDate}.`);
    if (result.newCars.length) console.log(`New since the last build: ${result.newCars.length} car(s).`);
    for (const warning of result.warnings) console.warn(`! ${warning}`);
  } else {
    console.log(`Sources unchanged (dealership stock for ${result.dealershipDate}).`);
  }

  const catalogue = await readJson(syncer.paths.catalogue);
  if (!catalogue) throw new Error('No catalogue was built');

  const lost = pricedCount(before) - pricedCount(catalogue);
  if (before && lost > MAX_PRICE_LOSS) {
    throw new Error(
      `${lost} cars lost their price in this sync (${pricedCount(before)} -> ${pricedCount(catalogue)}). ` +
        'A source was probably down; not publishing. The next run will try again.'
    );
  }

  // 2. Photos and logos -----------------------------------------------------
  const images = createImageService({
    dataDir: DATA_DIR,
    getLogoUrl: (makerId) => catalogue.makers.find((m) => m.id === makerId)?.logo || null,
  });

  if (!skipPhotos) {
    const jobs = catalogue.cars.flatMap((car) => (car.shots || []).map((shot) => ({ id: car.id, shot })));
    let downloaded = 0;
    let failed = 0;
    let done = 0;
    const started = Date.now();
    // The image service already limits itself to a few requests at a time;
    // this pool only keeps it fed.
    await mapPool(jobs, 8, async ({ id, shot }) => {
      try {
        const r = await images.photoSet(id, shot, PHOTO_WIDTHS);
        if (r.downloaded) downloaded += 1;
      } catch (error) {
        failed += 1;
        if (failed <= 10) console.warn(`! photo car${id}_${shot}: ${error.message}`);
      }
      done += 1;
      if (downloaded > 0 && done % 250 === 0) log(`photos: ${done}/${jobs.length}`);
    });
    console.log(
      `Photos: ${jobs.length} shots, ${downloaded} new, ${failed} failed (${Math.round((Date.now() - started) / 1000)}s).`
    );
    if (jobs.length && failed > jobs.length / 2) throw new Error('More than half the photos failed; not publishing.');

    let logoFailed = 0;
    await mapPool(catalogue.makers.filter((m) => m.logo), 6, async (m) => {
      try {
        await images.logo(m.id);
      } catch {
        logoFailed += 1;
      }
    });
    if (logoFailed) console.warn(`! ${logoFailed} maker logos could not be fetched`);
  }

  // 3. Lay the site's files out ---------------------------------------------
  const outData = path.join(PUBLIC_DIR, 'data');
  await fs.mkdir(outData, { recursive: true });
  await fs.copyFile(syncer.paths.catalogue, path.join(outData, 'catalogue.json'));
  await fs.copyFile(syncer.paths.history, path.join(outData, 'history.json'));

  const outImg = path.join(PUBLIC_DIR, 'img');
  try {
    await fs.cp(images.imageDir, outImg, { recursive: true, force: true });
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    await fs.mkdir(outImg, { recursive: true });
  }

  // What the page reads to show "built on ..." and to notice a newer build.
  await writeJsonAtomic(path.join(outData, 'build.json'), {
    generatedAt: catalogue.generatedAt,
    dealershipDate: catalogue.dealershipDate,
    builtAt: new Date().toISOString(),
  });

  const changed = result.changed || full || !before || before.generatedAt !== catalogue.generatedAt;
  await setOutput('changed', changed ? 'true' : 'false');
  console.log(`Site data written to app/public/ (${catalogue.cars.length} cars).`);
}

main().catch((error) => {
  console.error(`Build failed: ${error.message}`);
  process.exitCode = 1;
});
