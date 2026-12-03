/**
 * Which opt-in specs a Playwright run asks for (playwright.config.ts). The recording demo and the soak
 * run only when asked for, outside every gate.
 *
 * "Asked for" is read from the command line the user typed: a spec path or filter (`e2e/soak.spec.ts`,
 * `soak`), a `--grep` value (`@soak`), or an environment switch. The folder a run happens in is not
 * asked for: a worktree named `overnight-soak-x` puts "soak" into the Playwright CLI's own path
 * (`...\overnight-soak-x\node_modules\@playwright\test\cli.js`), and the pre-push hook then ran the
 * soak by accident.
 */
export interface RunFlags {
  isRecordingRun: boolean;
  isSoakRun: boolean;
}

/** An argument's last path segment, after the value of a `--flag=value`. */
function lastSegment(arg: string): string {
  const value = arg.startsWith('-') && arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : arg;
  return value.split(/[\\/]/).pop() ?? '';
}

/**
 * @param argv `process.argv`: the runtime and the CLI script come first, so only what follows is the user's
 * @param env `process.env`
 */
export function runFlags(argv: readonly string[], env: Readonly<Record<string, string | undefined>>): RunFlags {
  const named = argv.slice(2).map(lastSegment);
  return {
    isRecordingRun: named.some((name) => name.includes('gameplay-record') || name.includes('@record')) || !!env.RECORD_DURATION_MS,
    isSoakRun: named.some((name) => name.includes('soak')) || env.SOAK === '1',
  };
}
