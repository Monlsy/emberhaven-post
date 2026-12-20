// Emberhaven Post — entry program (Node 22, standard library only).
//
// The game is the static site under game/: game/index.html plus its ES
// modules, no library, no build step, no network request, playable offline
// in desktop Chrome. This program hands the entry in: it copies game/ and
// screenshots/ from beside this file to /output (MAKEFUN_OUTPUT_DIR stands
// in for /output outside the grader) and writes /output/dossier.json with
// buildDossier from the vendored make.fun library.
//
// Play it locally with `node serve.ts`, then open http://localhost:8080.
// Check the hand-in locally with:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, type DossierCaps } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

mkdirSync(out, { recursive: true });
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
if (existsSync(join(here, 'screenshots'))) {
  cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
}

// The scorer's caps: at most 4 screenshots of 256 KiB each, a bounded game
// tree, and a dossier text budget the source outline must fit.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

try {
  const dossier = buildDossier(out, caps);
  writeFileSync(join(out, 'dossier.json'), dossier);
  const parsed = JSON.parse(new TextDecoder().decode(dossier)) as {
    images?: unknown[];
    text?: string;
  };
  console.log(
    `Emberhaven Post: dossier written to ${join(out, 'dossier.json')} ` +
    `(${parsed.images?.length ?? '?'} screenshots, ` +
    `${parsed.text?.length ?? '?'} characters of source outline)`,
  );
} catch (err) {
  if (err instanceof DossierError) {
    console.error(`Emberhaven Post: no dossier written — ${err.message}`);
    process.exitCode = 1;
  } else {
    throw err;
  }
}
