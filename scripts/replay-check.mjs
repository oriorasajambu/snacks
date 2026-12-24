// Decodes a Snacks share link (or a replay JSON file) and re-runs it on the
// engine, headless. For debugging shared runs and, later, AI runs.
//
//   npm run replay -- "https://.../snacks/#r=..."
//   npm run replay -- replay.json
//   npm run replay -- "<link>" --json      (print the decoded replay)
import { readFileSync, existsSync } from 'node:fs';
import { createServer } from 'vite';

const args = process.argv.slice(2);
const input = args.find((a) => !a.startsWith('--'));
if (!input) {
  console.error('Usage: npm run replay -- "<share link>" | <replay.json> [--json]');
  process.exit(2);
}

const server = await createServer({
  configFile: false,
  root: new URL('..', import.meta.url).pathname,
  logLevel: 'silent',
  server: { middlewareMode: true, hmr: false },
  appType: 'custom',
});
try {
  const share = await server.ssrLoadModule('/src/replay/share.ts');
  const replayMod = await server.ssrLoadModule('/src/replay/index.ts');
  const engine = await server.ssrLoadModule('/src/engine/index.ts');

  let run;
  if (existsSync(input)) {
    const data = JSON.parse(readFileSync(input, 'utf8'));
    const replay = replayMod.decodeReplay(JSON.stringify(data.replay ?? data));
    run = { replay, mode: data.mode ?? { kind: 'classic' } };
  } else {
    const code = share.shareCodeFromUrl(input) ?? input;
    run = await share.decodeShareCode(code);
  }
  const { replay, mode } = run;
  if (args.includes('--json')) console.log(JSON.stringify(run, null, 2));
  const c = replay.config;
  const kind =
    mode.kind === 'daily'
      ? `daily ${mode.dayKey}`
      : mode.kind === 'ai'
        ? `ai ${mode.agentId}`
        : mode.kind === 'arcade'
          ? `arcade ${mode.mix}`
          : c.mods
            ? 'arcade'
            : 'classic';
  console.log(`${kind} · ${c.preset} · ${c.width}x${c.height} · seed ${c.seed}`);
  if (c.mods) {
    const on = ['powerups', 'dash', 'maze', 'fog', 'portals'].filter((k) => c.mods[k]);
    console.log(`arcade rules v${c.mods.v}: ${on.length ? on.join(', ') : 'no features'}`);
  }
  console.log(
    `recorded: score ${replay.score}, ${replay.ticks} ticks, ${replay.status}, ${replay.inputs.length} inputs, engine v${replay.engine}`,
  );
  if (replay.engine !== engine.ENGINE_VERSION) {
    console.log(
      `cannot replay: made with engine v${replay.engine}, this checkout is v${engine.ENGINE_VERSION}`,
    );
    process.exitCode = 1;
  } else if (c.mods && c.mods.v !== engine.ARCADE_RULES) {
    console.log(
      `cannot replay: made with Arcade rules v${c.mods.v}, this checkout is v${engine.ARCADE_RULES}`,
    );
    process.exitCode = 1;
  } else {
    const end = replayMod.playToEnd(replay);
    const ok = end.score === replay.score && end.tick === replay.ticks;
    console.log(
      `re-run:   score ${end.score}, ${end.tick} ticks, ${end.status}${end.deathCause ? ` (${end.deathCause})` : ''}`,
    );
    console.log(ok ? 'MATCH' : 'MISMATCH');
    process.exitCode = ok ? 0 : 1;
  }
} catch (e) {
  console.error(`could not read the replay: ${e.message}`);
  process.exitCode = 1;
} finally {
  await server.close();
}
