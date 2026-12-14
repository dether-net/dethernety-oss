/**
 * The ignore rule for `threat-analysis/`: whether the findings are kept out of git (the default) or committed.
 *
 * A findings file in a public repository is a list of the system's weak points, so the first findings file written
 * also writes `threat-analysis/.gitignore` in its "not committed" state. Only a person's choice switches it. The two
 * texts are Dethereal's own; any other content is a rule written by hand (or cloned), reported as it is, never read
 * as either state.
 */

export type IgnoreRule = 'not_committed' | 'committed'
export type IgnoreState = IgnoreRule | 'absent' | 'hand_written'

const HEADER = '# Written by Dethereal. Change it through Dethereal, so the choice stays a person\'s.\n'

const TEXTS: Record<IgnoreRule, string> = {
  // Everything here stays out of git; the rule itself may be committed, so a clone keeps it.
  not_committed: `${HEADER}# The findings here are kept out of git (not committed).\n*\n!.gitignore\n`,
  // The findings are committed; the lock and unfinished writes never are.
  committed: `${HEADER}# The findings here are committed to git.\n/.lock\n/.lock.*\n.*.tmp\n`,
}

export function ignoreRuleText(rule: IgnoreRule): string {
  return TEXTS[rule]
}

/** The state `threat-analysis/.gitignore`'s bytes say, given null when the file is absent. */
export function ignoreStateOf(bytes: Buffer | string | null): IgnoreState {
  if (bytes === null) return 'absent'
  const text = typeof bytes === 'string' ? bytes : bytes.toString('utf8')
  for (const rule of Object.keys(TEXTS) as IgnoreRule[]) if (text === TEXTS[rule]) return rule
  return 'hand_written'
}
