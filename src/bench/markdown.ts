import type { BoardReport, ComparisonsFile } from './core';
import { boardKey } from './seeds';

export interface RunLinks {
  /** Share links for each agent's best and worst game, by board key then agent id. */
  readonly [board: string]: { readonly [agentId: string]: { best: string; worst: string } };
}

const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;
const num = (n: number): string => n.toLocaleString('en-US');

/** The page to read: one table per board, then the verdicts. */
export function resultsMarkdown(
  reports: readonly BoardReport[],
  comps: ComparisonsFile,
  links: RunLinks,
  commit: string,
): string {
  const first = reports[0];
  const out: string[] = [];
  out.push('# Snacks benchmark results', '');
  out.push(
    `Set \`${first?.set ?? '?'}\` · engine v${first?.engine ?? '?'} · bench v${first?.bench ?? '?'} · commit \`${commit}\`. Written by \`npm run bench -- --set test --update\`; do not edit by hand.`,
    '',
  );
  out.push(
    '**Fill** is food eaten as a share of what the board holds, with a 95% bootstrap interval. A challenger **beats** a baseline when, paired by seed, the 95% lower bound of its lead in fill is above zero. Against an agent that wins every game, a tie on fill is settled by moves per food on the games both won.',
    '',
  );
  for (const r of reports) {
    const key = boardKey(r.board.width, r.board.height);
    const games = r.agents.find((a) => a.applicable)?.summary?.games ?? 0;
    out.push(`## ${key} (${num(games)} games)`, '');
    out.push(
      '| Agent | Fill (95%) | Win rate | Median score | Moves per food | Won | Dead | Stalled | Capped | Errors | Best | Worst |',
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    );
    const rows = [...r.agents].sort(
      (x, y) => (y.summary?.fill.mean ?? -1) - (x.summary?.fill.mean ?? -1),
    );
    for (const a of rows) {
      if (!a.applicable || !a.summary) {
        out.push(`| ${a.label} (\`${a.id}\`) | n/a: no cycle on this board | | | | | | | | | | |`);
        continue;
      }
      const s = a.summary;
      const o = s.outcomes;
      const l = links[key]?.[a.id];
      out.push(
        `| ${a.label} (\`${a.id}\`) | ${pct(s.fill.mean)} (${pct(s.fill.lo)} to ${pct(s.fill.hi)}) | ${pct(s.winRate.mean)} | ${s.score.median} | ${s.movesPerFood === null ? '-' : s.movesPerFood.toFixed(1)} | ${o.won} | ${o['dead-wall'] + o['dead-self']} | ${o.stalled} | ${o.capped} | ${o.error} | ${l ? `[watch](${l.best})` : ''} | ${l ? `[watch](${l.worst})` : ''} |`,
      );
    }
    out.push('');
    const board = comps.boards.find((b) => b.board === key);
    const live = rows.filter((a) => a.applicable);
    if (board && live.length > 1) {
      out.push('Verdicts, row against column:', '');
      out.push(
        `| | ${live.map((a) => a.label).join(' | ')} |`,
        `| --- |${live.map(() => ' --- |').join('')}`,
      );
      for (const a of live) {
        const cells = live.map((b) => {
          if (a === b) return '';
          const c = board.pairs.find((p) => p.a === a.id && p.b === b.id);
          return c ? c.verdict : '';
        });
        out.push(`| ${a.label} | ${cells.join(' | ')} |`);
      }
      out.push('');
    }
  }
  return out.join('\n');
}
