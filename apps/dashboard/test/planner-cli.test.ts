/**
 * The command-line planner (scripts/planner/cli.mts) and the terrain file in
 * the repository, run for real: this is what a person or a tool gets.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const cli = resolve(import.meta.dirname, '../../../scripts/planner/cli.mts');
const run = (...args: string[]): string =>
  execFileSync(process.execPath, [cli, ...args], {
    encoding: 'utf8',
    // No key and no server: everything here works on a plan file.
    env: { ...process.env, ATRIGRID_PLANNER_TOKEN: '', HOME: tmpdir() },
  });

function planFile(): string {
  const file = join(mkdtempSync(join(tmpdir(), 'plan-')), 'plan.json');
  writeFileSync(file, JSON.stringify({ name: 'test', data: { sites: [] } }));
  return file;
}

describe('planner command line', () => {
  it('prints its help', () => {
    expect(run('help')).toContain('suggest-gateways');
  });

  it('reads the ground and buildings of Tripoli from the terrain file', () => {
    // The citadel stands on a hill above the old city; open sea lies to the north-west.
    const citadel = JSON.parse(run('point', '34.4334', '35.8444', '--json'));
    expect(citadel.inside).toBe(true);
    expect(citadel.groundM).toBeGreaterThan(25);
    expect(citadel.groundM).toBeLessThan(80);
    const sea = JSON.parse(run('point', '34.47', '35.79', '--json'));
    expect(sea.groundM).toBeLessThan(3);
    expect(sea.buildingM).toBe(0);
    expect(JSON.parse(run('point', '35.5', '36.5', '--json')).inside).toBe(false);
  });

  it('builds a plan in a file, suggests a gateway for it and judges the result', () => {
    const file = planFile();
    run('add', file, 'node', 'Tell', '34.4367', '35.8344');
    run('add', file, 'node', 'Mina', '34.4500', '35.8130');
    const before = JSON.parse(run('analyze', file, '--json'));
    expect(before.counts.unserved).toBe(2);

    const suggested = JSON.parse(
      run('suggest-gateways', file, '--count', '1', '--apply', '--json'),
    );
    expect(suggested.basis).toBe('nodes');
    expect(suggested.suggestions).toHaveLength(1);
    expect(suggested.suggestions[0].coveredAfter).toBe(2);

    const saved = JSON.parse(readFileSync(file, 'utf8'));
    expect(saved.data.sites.map((s: { kind: string }) => s.kind)).toEqual([
      'node',
      'node',
      'gateway',
    ]);
    const after = JSON.parse(run('analyze', file, '--json'));
    expect(after.counts.good).toBe(2);
    expect(run('analyze', file)).toMatch(/Tell\s+GOOD/);
    expect(run('link', file, 'gw-1', 'Tell')).toContain('Tightest point');

    run('set', file, 'Tell', '--height', '6', '--mount', 'roof');
    run('move', file, 'Mina', '34.4510', '35.8140');
    run('remove', file, 'gw-1');
    const end = JSON.parse(readFileSync(file, 'utf8'));
    expect(end.data.sites).toHaveLength(2);
    expect(end.data.sites[0]).toMatchObject({ heightM: 6, mount: 'roof' });
    expect(end.data.sites[1]).toMatchObject({ lat: 34.451, lon: 35.814 });
  });

  it('says what is wrong instead of crashing', () => {
    const fails = (...args: string[]): string => {
      try {
        run(...args);
      } catch (error) {
        return String((error as { stderr?: string }).stderr);
      }
      return '';
    };
    expect(fails('nonsense')).toContain('Unknown command');
    expect(fails('plans')).toContain('No planner access key');
    expect(fails('link', planFile(), 'nope', 'nope')).toContain('No gateway "nope"');
    expect(fails('point', 'abc', '1')).toContain('must be a number');
  });
});
