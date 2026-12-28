# Working on Chat Reader for Claude

Chrome extension, Manifest V3, plain JavaScript. `extension/` is loaded by Chrome as it is: no build step, no package dependencies, no network requests. Intent and spec: `docs/1-intent.md`, `docs/2-spec.md`.

## Fixing a reported problem
1. Get the version and, for page problems, the page report. Claude's markup changes often: if messages are not found, compare the report with the selectors in `extension/src/page.js`, and copy the new structure into `test/claude-page.js`.
2. Write a test that fails for the reported reason, then fix it.
3. Run `npm test`. Everything must pass.
4. Raise the version: `npm run version:set 1.2.3` (last number for fixes, middle one for features). Without a new version, installed copies do not reload.
5. Add an entry to `CHANGELOG.md` under that version, in words a user understands.
6. Commit and push to `main`. GitHub runs the tests and publishes the release.
7. Tell the user to double-click `update.command` and open the player.

## Where things are
| File in `extension/src/` | Job |
|---|---|
| `page.js` | finds messages, turns them into passages |
| `transcript.js` | keeps the whole chat in order while Claude removes rows |
| `speech-text.js`, `math.js`, `code-block.js`, `phrases.js` | wording |
| `voices.js`, `engine.js`, `player.js` | voice choice, browser speech, reading order |
| `natural.js`, `../natural/` | the natural voices: hidden page (`offscreen.js`), model (`worker.js`), sounds and word timing (`pronounce.js`); parts by others in `LICENSES.md` |
| `panel.js`, `highlight.js`, `main.js` | player, marking, wiring |

## Rules
- Never change Claude's own page; never put chat text in the page report.
- Chat text may leave the computer only through an online voice the user picked.
- No `innerHTML`. Comments explain why, not what.
