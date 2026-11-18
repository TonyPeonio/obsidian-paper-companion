Nothing new to learn: the same six commands, with the ways they could lose text or fail without a word closed off, and settings that Obsidian's search can find.

**Fixed**
- A PDF that pdf.js cannot open (damaged, password-protected) made *Write reading notes* and *Ask this paper* do nothing at all, and made *Find quotes across papers* throw away the papers it had already read and leave its progress notice on screen for good. Each of these is now reported with the reason, and a quote search carries on with the other papers.
- An answer in which the model used `#` or `##` headings, or a code block with `#` comments, ended the *Q&A* section as far as the next write could tell: the next answer was inserted into the middle of the previous one, and rewriting reading notes left old text behind. Section boundaries now ignore code blocks, the model's headings are kept at `###`, and a code fence the model left open is closed so it cannot swallow *My notes*.
- *Find quotes across papers* replaced the note of an earlier search when the same question was asked again, including anything added to it. A repeat now gets its own note (`… 2.md`).
- After a sync from an export file instead of the local API (or the other way round), existing literature notes were no longer recognised: *Write reading notes* and *Ask this paper* disappeared from the command palette and *Find papers* created a duplicate note. Notes are now matched across both sources, and by citation key when the Zotero key is unknown. A note moved into a subfolder of the notes folder is found too.
- A sync that returned no papers (Zotero still loading, an export of an empty collection) emptied the library and discarded every embedding. The last synced library is kept.
- After changing the embedding model, searches compared queries from the new model with vectors from the old one until the next sync, which ranks by noise. Search uses keywords until the library is embedded again, and says so.
- A literature note's `pdf` field went stale when the PDF moved and then blocked reading for good. The path from the last sync is tried as well.
- Opening a literature note that needed nothing could still rewrite it (Windows line endings, no blank line after the frontmatter), and an empty frontmatter block got a second one stacked above it.
- Dates in *Q&A*, reading-note footers and quote searches were UTC dates, so the next day's date in the evening west of Greenwich. They are local dates.
- An export file saved with a byte-order mark could not be read.

**Changed**
- *Write reading notes* asks before replacing a *Reading notes* section that already has text, and refuses a second run on the same note while the first is still working.
- *Find papers* shows whether it is searching by meaning or by keywords, and what would turn the second into the first. On a library that was never synced it syncs and then opens the search.
- *Find quotes across papers* says in its prompt and in the note whether the papers were ranked by meaning or by keywords, and tells "no paper matched" apart from "the matching papers have no PDF".
- The sync summary counts papers whose linked PDF could not be located and names the setting that fixes it. A missing, unreadable or malformed export file is reported with its path and what to export, instead of `ENOENT` or `Unexpected token`.
- Settings: the *Test* buttons write their result under the setting, where it stays readable, and the Ollama test lists the models that are not installed with the commands to pull them. A number outside its range is marked and not saved (a bad paper count used to become 5 without a sign). Saved settings are checked when the plugin loads.
- On Obsidian 1.13 and later, every setting is found by the settings search; older versions show the same rows.
- Reading notes, answers and merged frontmatter are written in one atomic step (`vault.process`).

**Unchanged**
- The format of literature notes and quote-search notes, the frontmatter keys, the commands and their ids, and the saved data.

**Checked**
- 73 unit tests (42 in 0.1.2); type check, the Obsidian review lint at zero warnings (it was at two) and the production build pass. Nothing here was run against a live Zotero, Ollama or Obsidian window, and `npm run quotes:pdf-live` (the check over real PDFs from 0.1.2) was not rerun.
