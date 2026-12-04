import { extractNoteSnippet, extractNoteTitle, extractTags } from './tags';
import type { Note } from './types';

function makeDemoNote(
  id: string,
  name: string,
  hoursAgo: number,
  content: string,
  folderPath = '/Notes',
): Note {
  const pathDisplay = `${folderPath}/${name}`;
  const title = extractNoteTitle(content, name);
  const snippet = extractNoteSnippet(content, title, name);
  const tags = extractTags(content, name);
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
- Switch between 15 themes and adjust font size in **Settings** (or press \`Cmd/Ctrl +\` / \`-\`).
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
      'demo-1b',
      'Keyboard Shortcuts.md',
      0.4,
      `# Keyboard Shortcuts

This is a nested child note stored inside \`/Notes/Welcome to Dropbox Bear/Keyboard Shortcuts.md\`.

Use the breadcrumb bar above to jump back up to **Welcome to Dropbox Bear**, or add more subnotes and folders below!

- \`Cmd/Ctrl + S\` — Save now
- \`Cmd/Ctrl + N\` — Create new note or canvas
- \`Cmd/Ctrl + \\\\\` — Toggle Focus Mode
- \`Cmd/Ctrl + Shift + \\\\\` — Toggle Tags Sidebar

#welcome`,
      '/Notes/Welcome to Dropbox Bear',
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
    makeDemoNote(
      'demo-7',
      'Product Architecture.canvas',
      1,
      JSON.stringify(
        {
          nodes: [
            {
              id: 'grp-workspace',
              type: 'group',
              x: -40,
              y: -50,
              width: 720,
              height: 410,
              color: '5',
              label: 'Workspace Architecture',
            },
            {
              id: 'node-intro',
              type: 'text',
              x: 0,
              y: 10,
              width: 280,
              height: 150,
              color: '6',
              text: '### Visual Canvas\n\nDouble-click any card to edit Markdown, drag corners to resize, or click **Draw Arrow** to connect cards.\n\nSee [[Q4 Launch Checklist]] #work/projects/dropbox-bear',
            },
            {
              id: 'node-file',
              type: 'file',
              x: 340,
              y: 10,
              width: 300,
              height: 180,
              file: 'Welcome to Dropbox Bear.md',
            },
            {
              id: 'node-link',
              type: 'link',
              x: 0,
              y: 210,
              width: 280,
              height: 110,
              color: '4',
              url: 'https://jsoncanvas.org',
            },
            {
              id: 'node-sync',
              type: 'text',
              x: 340,
              y: 225,
              width: 300,
              height: 100,
              color: '3',
              text: '**Portable Format**\n\nSaved as standard `.canvas` JSON compatible with Obsidian.',
            },
          ],
          edges: [
            {
              id: 'edge-1',
              fromNode: 'node-intro',
              fromSide: 'right',
              toNode: 'node-file',
              toSide: 'left',
              label: 'references',
            },
            {
              id: 'edge-2',
              fromNode: 'node-intro',
              fromSide: 'bottom',
              toNode: 'node-link',
              toSide: 'top',
            },
            {
              id: 'edge-3',
              fromNode: 'node-file',
              fromSide: 'bottom',
              toNode: 'node-sync',
              toSide: 'top',
            },
          ],
        },
        null,
        2,
      ),
    ),
  ];
}
