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
      'Welcome to Antler.md',
      0.5,
      `# Welcome to Antler

Connect and organize your thoughts, projects, and tasks across **Dropbox**, **Google Drive**, or a **Local Folder**.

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

#welcome #work/projects/antler`,
    ),
    makeDemoNote(
      'demo-1b',
      'Keyboard Shortcuts.md',
      0.4,
      `# Keyboard Shortcuts

This is a nested child note stored inside \`/Notes/Welcome to Antler/Keyboard Shortcuts.md\`.

Use the breadcrumb bar above to jump back up to **Welcome to Antler**, or add more subnotes and folders below!

- \`Cmd/Ctrl + S\` — Save now
- \`Cmd/Ctrl + N\` — Create new note or canvas
- \`Cmd/Ctrl + \\\\\` — Toggle Focus Mode
- \`Cmd/Ctrl + Shift + \\\\\` — Toggle Tags Sidebar

#welcome`,
      '/Notes/Welcome to Antler',
    ),
    makeDemoNote(
      'demo-2',
      'Q4 Launch Checklist.md',
      4,
      `# Q4 Launch Checklist

#work/projects/antler #work/planning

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
      'Quick Scratchpad.txt',
      180,
      `Quick Scratchpad

This is a plain .txt file — Antler now supports reading, editing, searching, and creating .txt files alongside .md and .canvas!

- [ ] Try pressing Cmd/Ctrl+F to search inside this note
- [ ] Add a tag like #ideas/app to see it appear in the tag tree`,
    ),
    makeDemoNote(
      'demo-8',
      'Increments.md',
      0.2,
      `# Increments

#goal

## Tasks
- [x] VTN product creation
- [/] Create user survey #website-redesign @2026-12-18
- [ ] Update security bulletin data @2026-12-20

| Goal | Status | Start Date | Target Date |
| --- | --- | --- | --- |
| Fuchsia 1 | In progress | 2026-11-23 | 2026-12-18 |
| Fuchsia 2 | Not started | 2027-01-04 | 2027-01-29 |
| Gold 1 | Not started | 2027-02-01 | 2027-02-26 |
| Gold 2 | Not started | 2027-03-01 | 2027-03-26 |
| Hazel 1 | Not started | 2027-03-29 | 2027-04-23 |`,
    ),
    makeDemoNote(
      'demo-9',
      'Website Redesign.md',
      0.3,
      `# Website Redesign
#goal/website-redesign @2026-12-07..2026-12-23 @due:2026-12-23

## Tasks
- [x] VTN product creation
- [/] Create user survey #design @2026-12-18
- [!] Security compliance review #admin @2026-12-16
- [ ] Finalize UI kit @2026-12-20

## Study Notes
#cards/architecture
- Reverse proxy :: A server that forwards client requests to backend servers
- Idempotency :: Making the same request multiple times produces the same result as making it once`,
    ),
    makeDemoNote(
      'demo-10',
      'Japanese Vocabulary.md',
      0.6,
      `# Japanese Vocabulary

#cards/vocab

- 習慣 (しゅうかん) :: habit, custom
- 設計 (せっけい) :: design, plan, architecture
- 進捗 (しんちょく) :: progress, advancement

What is the difference between **継続 (けいぞく)** and **習慣 (しゅうかん)**?
?
**継続** means continuation / keeping something going, while **習慣** means an established habit or custom.

| Term | Meaning |
| --- | --- |
| 改善 (かいぜん) | continuous improvement |
| 確認 (かくにん) | confirmation, verification |`,
    ),
    makeDemoNote(
      'demo-11',
      '2026-12-16.md',
      0.1,
      `# 2026-12-16

#daily/2026-12-16 #journal/2026/december

## Today's Focus
- [ ] Review Fuchsia 1 milestone readiness @2026-12-16
- [x] Sync with design team on component tokens

## Notes
Daily notes named \`YYYY-MM-DD.md\` or tagged with \`#daily/YYYY-MM-DD\` link automatically to the Calendar Day view.`,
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
              text: '### Visual Canvas\n\nDouble-click any card to edit Markdown, drag corners to resize, or click **Draw Arrow** to connect cards.\n\nSee [[Q4 Launch Checklist]] #work/projects/antler',
            },
            {
              id: 'node-file',
              type: 'file',
              x: 340,
              y: 10,
              width: 300,
              height: 180,
              file: 'Welcome to Antler.md',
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
    makeDemoNote(
      'demo-csv-budget',
      'Q1 Budget & Tasks.csv',
      1,
      [
        'Item,Status,Tags,Qty,Unit Price,Total,Due Date,Paid',
        'Design System Audit,Done,Design; UI,1,450,=D2*E2,2026-01-15,true',
        'Cloud Hosting,In Progress,Infra; Ops,3,85,=D3*E3,2026-02-01,true',
        'User Research Interviews,Planned,Research; Product,5,120,=D4*E4,2026-02-18,false',
        'Domain Renewal,Done,Infra,2,18,=D5*E5,2026-01-09,true',
        'Total,,,,=AVERAGE(E2:E5),=SUM(F2:F5),,',
      ].join('\n'),
    ),
  ];
}
