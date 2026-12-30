# Plain text for everything Members write

Comments, a Market's rules, Topic descriptions and reviews are plain text, written in a textarea and stored as a string. A link on a line of its own shows what it points at, loaded only once it scrolls into view: an https image, a `.mp4` or `.webm` video, a YouTube video (`react-lite-youtube-embed`, from youtube-nocookie, with the player loading on click), a Market in this Club as its card, and a preview card for anything else. Every other link stays a link in its line. We chose this because the rich-text editor (TipTap 2 beta and ProseMirror, about 86 KiB gzipped) loaded on any page that showed formatted text, and a small Club writes short notes, where formatting buys little.

Rich text went in one step, with no reading of the old format left in the app. Migration `0029_plain_text_content.sql` rewrote every stored document once, in SQL. Each paragraph, heading and list item became a line, with "- " or "3. " before a list item. A link kept its text with its address after it, and a mention kept "@name". An image, embed, link preview or tweet became its address on a line of its own, so the reader shows it again. The API takes plain strings only: `html`, `markdown`, `descriptionHtml`, `descriptionMarkdown`, `descriptionJson` and a JSON document in place of the text all get a 400, so a client still sending rich text hears about it. Browser drafts moved to new storage keys, so an old draft isn't read.

Mentions were off until a composer that suggests names existed: "@name" was text, linked nowhere and notified no one, and @traders went with it. [ADR 0010](0010-mentions-saved-with-the-text.md) brought them back. X posts show as a link card, since X is cut (ADR 0005).

## Considered Options

- **Keep TipTap, load it only to write.** We did this: reading formatted text still loaded the editor's renderer.
- **Our own renderer for the stored JSON.** It would have kept old content without the editor, but it meant owning a renderer and a sanitizer for a format nothing writes any more.
- **TipTap 3.** A rewrite of every editor use for an editor of the same size.
- **Markdown.** Members would see its syntax, and a Markdown parser costs about what the plain-text reader saves.
- **Embeds written by hand.** We use the browser's own lazy images and video, a YouTube facade library, and the existing Market card and link-preview endpoint, so none of the embed rendering is ours.
