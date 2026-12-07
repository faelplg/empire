# ADR 0001: Temporary overview components in Empire

Status: Accepted
Date: 2026-12-07
Issue: faelplg/empire#10 (v0.1), follow-up faelplg/empire#12 (v0.2)

## Context

The lab rule is that no UI component lives outside the design system without an ADR.

The overview redesign (issue #10, `docs/redesign/proposal.md`) needs three new components:

- the status chip: one of five statuses (Needs you, Blocked, At risk, No data, Ok), always a glyph plus a word;
- the module card: title, status chip, headline, at most three items, one open-in-source link and the read time;
- the answer strip: a question, a sentence that answers it, a status chip and one supporting line.

They belong in the Longward tool variant in `faelplg/design-systems`. On 2026-12-07 Rafael split the scope: v0.1 ships the page structure with Empire's current tokens, and the Longward identity (tokens, fonts, state colors and the design-system components) moves to v0.2 in issue #12.

## Decision

The status chip, the module card and the answer strip are born inside Empire, in `src/ui/render.ts`, `src/ui/states.ts` and `src/ui/empire.css`. They are temporary.

While they live in Empire:

- they use only the existing tokens in `src/ui/tokens.css` and add no color literal;
- the five statuses reuse existing color tokens, and the glyph plus the word carry the meaning, so color is reinforcement only;
- the module contract (`src/modules.ts`) is the extension point for new monitors and does not depend on how the components are drawn.

In v0.2 (issue #12) they move to `faelplg/design-systems` as Longward tool-variant components with their own state tokens, and Empire consumes them from there. Empire then deletes its own copies.

## Temporary source links

Each module's open-in-source link should land on a saved board view, and Demerzel status on the Demerzel cockpit (faelplg/demerzel#33). Neither exists yet (issue #10, blocked-by b), so v0.1 uses fallbacks derived from the board URL and the repositories the snapshot reads: Stuck work and Delivery risk open the board; Waiting on Rafael opens a GitHub pull request search scoped with `repo:` qualifiers to those repositories; CI health opens the owner's repository list; Demerzel status opens the Demerzel repository. Each is replaced by its saved view, or by the cockpit, when that exists. Item links follow the same rule: every item with a source links to it (a CI repository whose run could not be read links to its Actions page), and Demerzel tasks stay plain text because Demerzel exposes no per-task URL.

## Consequences

- v0.1 can ship the structure and the cuts without waiting for the design system.
- Empire holds three components the design system does not know about until #12 lands. This ADR is the record that they are temporary, and #12 is where they leave.
- Contrast, glyph and CSS tests in Empire cover the five statuses until the design system takes them over.
