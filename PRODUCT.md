# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Cortex Classic is for people with an existing Markdown vault, including
Obsidian and Logseq users. Their primary job is to orient themselves in the
vault, find a note or folder, and follow connections between notes.

## Product Purpose

Cortex Classic opens a folder of Markdown in place and makes its contents
navigable through search, note links, and spatial views. A successful session
lets someone recognize a familiar part of the vault, open the relevant note,
and continue to related material. Source comparison and decision trails extend
that workflow when the user wants to record their reasoning.

## Positioning

The Brain view maps folders to regions on a cortical surface, notes to stars,
and wikilinks to fibre tracts. Deterministic layouts give people landmarks they
can learn. Brain, Graph, Timeline, Atlas, Bento, and Decisions all draw from
the same vault scan, so changing views keeps the underlying notes and links.

## Operating Context

Cortex Classic serves a web interface from a local Rust binary. Windows and
macOS open it in a native desktop window with a tray icon. Linux opens it in
the browser. The binary can also export a read-only web snapshot.

A user can reopen a recent vault or choose a folder, explore it in the Brain,
search from the command palette, and open a note to follow its wikilinks and
backlinks. The first-run tour can use a generated demo vault.

## Capabilities and Constraints

- The Markdown files are the source of truth. Existing vaults open in place.
  Core workflows run locally without an account, cloud service, database, or
  model.
- Research briefs and idea refinements produce **structure notes** with
  wikilinks to their evidence. A **decision trail** stores optional confidence,
  review date, and predecessor fields in the note's frontmatter.
- External AI clients can use the optional stdio MCP server. Access is
  controlled per vault and denied by default when the vault has no access
  setting. Agent writes require a current note hash and are journaled.
- [GLOSSARY.md](GLOSSARY.md) defines vault, note, wikilink, structure note,
  decision trail, and other product terms.

## Brand Commitments

The product is Cortex Classic, the 2.x line. The public name is **Cortex** and
the existing tagline is **Your notes, as a brain.** The app icon is under
[assets/icons/](assets/icons/).

## Evidence on Hand

- [README.md](README.md) shows the first-run workflow, six views, and the
  generated demo vaults.
- [docs/screenshots/medium/](docs/screenshots/medium/) shows the six views on
  the seeded demo. The [large demo screenshots](docs/screenshots/giant/) show
  synthetic stress-test data.
- [docs/agent-guide.md](docs/agent-guide.md) documents how external clients
  work with a vault.

## Product Principles

- Prioritize orientation and navigation when product goals compete.
- Give users stable visual landmarks and a clear path from any view to a note.
- Preserve the portability of the user's Markdown, links, and frontmatter.
- Keep source comparisons and decision trails traceable to their evidence.

## Accessibility & Inclusion

Preserve keyboard access to search, view switching, and note navigation.
The Classic UI includes visible focus treatments, reduced-motion handling,
and forced-colors support.
