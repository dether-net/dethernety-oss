/**
 * The form of the message a turn's result is for, as one fixed line the agent reads with the result: the interview's
 * own rules (workflow/shared/interview.md: Asking's say-backs, and the part's read-back), repeated where the agent looks
 * after each call, since those rules lose their hold over a long interview. A test holds each line to the rules it
 * repeats, so the two can't drift.
 */

/** An answer turn's message: its say-back. */
export const FORM_ANSWER = "Say back in one line from say_back's names, at most 3, the rest counted by who has them; no list."

/** A read-back turn's message: the part's read-back. */
export const FORM_READ_BACK = "≤6 bullets, ≤120 plain words, the rest counted; kinds: one bullet, ≤3 named, the rest counted; No flow yet: one line; Still open: one line, ≤3 named, the rest counted by who can answer; then What's wrong or missing?"

export const formOf = (readBack: boolean | undefined): string => (readBack ? FORM_READ_BACK : FORM_ANSWER)
