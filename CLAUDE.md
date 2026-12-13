# LendLoom app (published copy): notes for Claude

This repo only publishes the LendLoom web app. The source of truth is `web/index.html` (and `web/crm.js`) in the
private `ig-post-bot` repo: make changes there, then copy them here. See that repo's CLAUDE.md for everything else.

## Definition of done: test it like a loan officer (owner's standing rule)
This applies to every Claude working on LendLoom: Claude Code sessions, Claude in Chrome, and any other assistant.
Never call a phase, feature or fix "done" until you have done all of this yourself, without being asked:

1. **Use it end to end in a real browser** (Playwright in Claude Code; the owner's own browser in Claude in Chrome),
   as a busy loan officer on their phone between calls would. Go through every flow the change touches: sign in,
   connect accounts, create, edit, approve, schedule, post, CRM. Use test data. Never publish to a real Instagram
   account or contact real people without the owner's OK.
2. **Check phone and desktop widths**, plus loading, empty and error states, a slow connection, double taps and the
   back button.
3. **Fix the quality-of-life problems you find before reporting.** Look for extra taps, unclear labels, missing
   confirmations or feedback, dead ends, lost typing and confusing errors. Ask yourself: would a loan officer finish
   this in under a minute, with no help? If not, improve it.
4. **Confirm the data really saved:** reload the page and check that it's still there.
5. **Report honestly:** what you tested, what you fixed, and anything you couldn't test and why. Never say "done"
   for something you didn't try.

