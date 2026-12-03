import { extractNoteSnippet, extractNoteTitle, extractTags } from './tags';
import type { Note } from './types';

function makeDemoNote(
  id: string,
  name: string,
  hoursAgo: number,
  content: string,
): Note {
  const pathDisplay = `/Notes/${name}`;
  const title = extractNoteTitle(content, name);
  const snippet = extractNoteSnippet(content, title);
  const tags = extractTags(content);
  const modified = new Date(Date.now() - hoursAgo * 3600 * 1000).toISOString();
  return {
    id,
    pathLower: pathDisplay.toLowerCase(),
    pathDisplay,
    name,
    rev: `demo-${id}`,
    serverModified: modified,
    content,
    title,
    snippet,
    tags,
  };
}

export function createDemoNotes(): Note[] {
  return [
    makeDemoNote(
      'demo-1',
      'Welcome to Dropbox Bear.md',
      0.5,
      `# Welcome to Dropbox Bear

Your private Markdown workspace backed directly by **Dropbox**.

## What you can do
- Organize notes with **Bear-style nested tags** like \`#work/projects/web\` or \`#journal/2026/december\`.
- Edit in **Live** (Bear-style inline Markdown), **Source**, or **Read** mode — changes sync live back to Dropbox.
- Switch between 10 themes and adjust font size in **Settings** (or press \`Cmd/Ctrl +\` / \`-\`).
- Render **Mermaid** diagrams inline:

\`\`\`mermaid
flowchart LR
  A[Edit in Browser] --> B[Live Preview]
  B --> C[Auto-Save]
  C --> D[(Dropbox .md)]
\`\`\`

> **Tip:** Click the diagram above to edit its Mermaid source, jump to [[Q4 Launch Checklist]], or click any tag in the sidebar to filter your notes.

#welcome #work/projects/dropbox-bear`,
    ),
    makeDemoNote(
      'demo-2',
      'Q4 Launch Checklist.md',
      4,
      `# Q4 Launch Checklist

#work/projects/dropbox-bear #work/planning

## Pre-flight
- [x] Configure Dropbox OAuth (PKCE)
- [x] Build nested tag tree sidebar
- [x] Add conflict-safe autosave
- [ ] Connect Netlify site and add Redirect URI

## Notes
Remember that Dropbox refresh tokens keep sessions alive seamlessly across reloads.`,
    ),
    makeDemoNote(
      'demo-3',
      'Weekly Sync Notes.md',
      26,
      `# Weekly Sync Notes

#work/meetings/team

## Highlights
- Reviewed design tokens for light and dark mode.
- Agreed on keeping Markdown files plain \`.md\` in Dropbox so they remain portable across Bear, Obsidian, and VS Code.

## Action Items
1. Test folder switcher with nested subfolders.
2. Add keyboard shortcuts (\`Cmd/Ctrl + S\` to save, \`Cmd/Ctrl + N\` for new note).`,
    ),
    makeDemoNote(
      'demo-4',
      'December Reflections.md',
      52,
      `# December Reflections

#journal/2026/december

Keeping all notes as plain Markdown files in a single Dropbox folder makes it effortless to edit from desktop or any web browser.

Favorite quote this week:
> Simplicity is about subtracting the obvious and adding the meaningful.`,
    ),
    makeDemoNote(
      'demo-5',
      'Sci-Fi Reading List.md',
      120,
      `# Sci-Fi Reading List

#reading/books/sci-fi #reading/2026

| Book | Author | Status |
| --- | --- | --- |
| The Left Hand of Darkness | Ursula K. Le Guin | Finished |
| Project Hail Mary | Andy Weir | Reading |
| Exhalation | Ted Chiang | Up Next |`,
    ),
    makeDemoNote(
      'demo-6',
      'Quick Scratchpad.md',
      180,
      `# Quick Scratchpad

This note has no tags yet, so it appears under **Untagged** in the sidebar.

Try adding \`#ideas/app\` anywhere in this text and watch the tag tree update live!`,
    ),
  ];
}
