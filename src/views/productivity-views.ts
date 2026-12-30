import DOMPurify from 'dompurify';
import { marked } from 'marked';
import {
  addDays,
  buildMonthGrid,
  comparePlainDates,
  diffDays,
  formatFullDate,
  formatMonthYear,
  formatRangeShort,
  formatShortDate,
  formatWeekdayShortDate,
  parsePlainDate,
  todayPlainDate,
} from '../plain-date';
import { safeSetHTML } from '../sanitize';
import {
  highlightTextHtml,
  orderTagsForSearch,
  parseSearchQuery,
  renderHighlightedTagHtml,
  tagMatchesExclude,
  tagMatchesInclude,
} from '../search';
import type { GcalEvent } from '../gcal-api';
import type { Note, SortOrder } from '../types';
import {
  formatDurationLabel,
  formatMinutesHHMM,
  type CalendarSpan,
  type FlashcardDeck,
  type FlashcardItem,
  type IndexedTask,
  type ProjectSummary,
  type TargetDateMarker,
  type TaskStatus,
  type TimeBlock,
} from '../workspace-tokens';

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function highlightHtmlTextSegments(html: string, terms: string[]): string {
  if (terms.length === 0) return html;
  return html
    .split(/(<[^>]+>)/g)
    .map((part) => {
      if (!part || part.startsWith('<')) return part;
      // Decode the few entities produced by DOMPurify/marked before re-highlighting
      const decoded = part
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'");
      return highlightTextHtml(decoded, terms);
    })
    .join('');
}

function renderTaskInlineMarkdownHtml(text: string, searchTerms: string[] = []): string {
  if (!text) return '';
  const hasMd = /[*_`~=[\]]/.test(text);
  if (!hasMd) {
    return searchTerms.length > 0 ? highlightTextHtml(text, searchTerms) : escapeHtml(text);
  }
  const withHighlights = text
    .split(/(`[^`\n]+`)/g)
    .map((seg, idx) =>
      idx % 2 === 1
        ? seg
        : seg.replace(/(?<!=)==(?!=)(?!\s)((?:[^=\n]|=(?!=))*?[^\s=])(?<!=)==(?!=)/g, '<mark>$1</mark>'),
    )
    .join('');
  const rawHtml = marked.parseInline(withHighlights, { async: false }) as string;
  // Keep only non-interactive inline tags because task text sits inside a <button>
  const cleanHtml = DOMPurify.sanitize(rawHtml, {
    ALLOWED_TAGS: ['strong', 'em', 'code', 'del', 's', 'mark'],
    ALLOWED_ATTR: [],
  });
  return searchTerms.length > 0 ? highlightHtmlTextSegments(cleanHtml, searchTerms) : cleanHtml;
}

/**
 * Crisp Bear-style circular pie progress icon (matches Projects & Flashcards mockups).
 */
export function renderPieProgressSvg(percent: number, size = 18): string {
  const clamped = Math.max(0, Math.min(100, percent));
  const r = 8;
  const cx = 10;
  const cy = 10;

  if (clamped >= 100) {
    return `<svg class="pie-progress-svg" width="${size}" height="${size}" viewBox="0 0 20 20" aria-hidden="true">
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="var(--accent)" />
    </svg>`;
  }

  let wedge = '';
  if (clamped > 0) {
    const angle = (clamped / 100) * Math.PI * 2;
    const x = cx + r * Math.sin(angle);
    const y = cy - r * Math.cos(angle);
    const largeArc = clamped > 50 ? 1 : 0;
    wedge = `<path d="M ${cx} ${cy} L ${cx} ${cy - r} A ${r} ${r} 0 ${largeArc} 1 ${x.toFixed(2)} ${y.toFixed(2)} Z" fill="var(--accent)" />`;
  }

  return `<svg class="pie-progress-svg" width="${size}" height="${size}" viewBox="0 0 20 20" aria-hidden="true">
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="var(--border-strong)" opacity="0.5" />
    ${wedge}
  </svg>`;
}

export function renderTaskStatusButtonHtml(task: IndexedTask, compact = false): string {
  const statusClass =
    task.status === 'done'
      ? 'is-done'
      : task.status === 'in-progress'
        ? 'is-progress'
        : task.status === 'blocked'
          ? 'is-blocked'
          : 'is-open';

  let inner = '';
  if (task.status === 'done') {
    inner =
      '<svg width="10" height="10" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M2.5 6.3L4.9 8.7L9.5 3.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  } else if (task.status === 'in-progress') {
    inner =
      '<svg width="10" height="10" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M6 1.5A4.5 4.5 0 0 1 6 10.5Z" fill="currentColor"/></svg>';
  } else if (task.status === 'blocked') {
    inner =
      '<svg width="10" height="10" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M6 2.8v3.6M6 8.8h.01" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  }

  const label =
    task.status === 'done'
      ? `Mark "${task.cleanText}" incomplete`
      : `Mark "${task.cleanText}" complete (Shift+click to cycle status)`;

  return `<button
    type="button"
    class="task-check-btn ${statusClass} ${compact ? 'is-compact' : ''}"
    data-toggle-task-path="${escapeHtml(task.notePathLower)}"
    data-toggle-task-line="${task.lineNumber}"
    data-toggle-task-status="${task.status}"
    title="${escapeHtml(label)}"
    aria-label="${escapeHtml(label)}"
  >${inner}</button>`;
}

export function nextStatusForClick(current: TaskStatus, cycle: boolean): TaskStatus {
  if (cycle) {
    const order: TaskStatus[] = ['open', 'in-progress', 'blocked', 'done'];
    return order[(order.indexOf(current) + 1) % order.length];
  }
  return current === 'done' ? 'open' : 'done';
}

// =========================================================================
// 1. Sidebar Mini Monthly Calendar
// =========================================================================

export function buildMiniCalendarHtml(
  year: number,
  month: number,
  selectedDateIso: string,
  activeDates: Set<string>,
  collapsed = false,
): string {
  const todayIso = todayPlainDate();
  const weeks = buildMonthGrid(year, month);
  const monthPrefix = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-`;

  const dayCells = collapsed
    ? ''
    : weeks
        .flat()
        .map((iso) => {
          const inMonth = iso.startsWith(monthPrefix);
          const dayNum = Number(iso.slice(8, 10));
          const isToday = iso === todayIso;
          const isSelected = iso === selectedDateIso;
          const hasDot = activeDates.has(iso);
          return `<button
        type="button"
        class="mini-cal-day ${inMonth ? '' : 'is-outside'} ${isToday ? 'is-today' : ''} ${isSelected ? 'is-selected' : ''}"
        data-mini-cal-date="${iso}"
        aria-label="${formatFullDate(iso)}"
      >
        <span class="mini-cal-num">${dayNum}</span>
        ${hasDot ? '<span class="mini-cal-dot" aria-hidden="true"></span>' : '<span class="mini-cal-dot-spacer" aria-hidden="true"></span>'}
      </button>`;
        })
        .join('');

  return `
    <div class="mini-calendar ${collapsed ? 'is-collapsed' : ''}" aria-label="Mini calendar">
      <div class="mini-cal-header">
        <div class="mini-cal-title-wrap">
          <button
            type="button"
            class="mini-cal-collapse-btn"
            id="mini-cal-toggle-btn"
            aria-expanded="${!collapsed}"
            aria-controls="mini-cal-body"
            aria-label="${collapsed ? 'Expand mini calendar' : 'Collapse mini calendar'}"
            title="${collapsed ? 'Expand calendar' : 'Collapse calendar'}"
          >
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true"><path d="M3 2l4 3-4 3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </button>
          <button type="button" class="mini-cal-title" id="mini-cal-open-btn" title="${collapsed ? 'Expand calendar' : 'Open Calendar'}">${escapeHtml(formatMonthYear(year, month))}</button>
        </div>
        <div class="mini-cal-nav" ${collapsed ? 'hidden' : ''}>
          <button type="button" class="mini-cal-nav-btn" id="mini-cal-prev" aria-label="Previous month">&lsaquo;</button>
          <button type="button" class="mini-cal-nav-btn" id="mini-cal-next" aria-label="Next month">&rsaquo;</button>
        </div>
      </div>
      <div id="mini-cal-body" ${collapsed ? 'hidden' : ''}>
        <div class="mini-cal-weekdays" aria-hidden="true">
          <span>S</span><span>M</span><span>T</span><span>W</span><span>T</span><span>F</span><span>S</span>
        </div>
        <div class="mini-cal-grid">
          ${dayCells}
        </div>
      </div>
    </div>
  `;
}

// =========================================================================
// 2. Projects List & Editor Summary Strip
// =========================================================================

export interface ProjectsListRenderOptions {
  projects: ProjectSummary[];
  selectedNotePath: string | null;
  secondaryNotePath?: string | null;
  pinnedNotes: Set<string>;
  starredNotes: Set<string>;
  searchQuery: string;
  sortOrder: SortOrder;
  statusFilter: 'all' | 'active' | 'completed';
}

export function buildProjectsListHtml(opts: ProjectsListRenderOptions): string {
  const { projects, selectedNotePath, secondaryNotePath = null, pinnedNotes, starredNotes, searchQuery, sortOrder, statusFilter } = opts;
  const parsed = parseSearchQuery(searchQuery);
  const activeParsed = parsed.isEmpty ? null : parsed;
  const activeTerms = activeParsed ? activeParsed.includeTerms : [];

  const cardsHtml =
    projects.length === 0
      ? `<div class="empty-state">
           <div>
             <h2>No projects yet</h2>
             <p>${
               searchQuery
                 ? 'No matching projects found.'
                 : 'Add <code>#goal</code> or <code>#project/name</code> to any note to track it here.'
             }</p>
           </div>
         </div>`
      : projects
          .map((p) => {
            const isActive = p.note.pathLower === selectedNotePath;
            const isSecondary = p.note.pathLower === secondaryNotePath;
            const isPinned = pinnedNotes.has(p.note.pathLower);
            const isStarred = starredNotes.has(p.note.pathLower);
            const openCount = p.openTasks + p.inProgressTasks + p.blockedTasks;

            const partsHtml: string[] = [];
            if (p.activeMilestone) {
              partsHtml.push(highlightTextHtml(p.activeMilestone.label, activeTerms));
              partsHtml.push(escapeHtml(p.activeMilestone.status));
              partsHtml.push(`Due ${escapeHtml(formatShortDate(p.activeMilestone.targetDate))}`);
            } else {
              const orderedProjTags = orderTagsForSearch(p.projectTags, activeParsed);
              if (orderedProjTags[0]) {
                const tagRes = renderHighlightedTagHtml(orderedProjTags[0], activeParsed);
                partsHtml.push(
                  tagRes.matched
                    ? `<span class="search-tag-inline-match">${tagRes.html}</span>`
                    : tagRes.html,
                );
              }
              if (p.totalTasks > 0) {
                if (openCount === 0) {
                  partsHtml.push(`${p.doneTasks}/${p.totalTasks} done`);
                } else {
                  partsHtml.push(`${openCount} open ${openCount === 1 ? 'task' : 'tasks'}`);
                }
              }
              if (p.targetDate) {
                partsHtml.push(`Due ${escapeHtml(formatShortDate(p.targetDate))}`);
              }
            }

            const sideBadgeHtml = isSecondary
              ? `<span class="note-card-side-badge" title="Open to the side">Side</span>`
              : '';

            const badges =
              isPinned || isStarred || isSecondary
                ? `<span class="note-card-badges">${sideBadgeHtml}${
                    isPinned
                      ? '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-label="Pinned"><path d="M16 3l5 5-4 4 1 6-5-5-6 6-1-1 6-6-5-5 6 1 4-4z"/></svg>'
                      : ''
                  }${
                    isStarred
                      ? '<svg width="12" height="12" viewBox="0 0 24 24" fill="#eab308" aria-label="Starred"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>'
                      : ''
                  }</span>`
                : '';

            const titleHtml =
              activeTerms.length > 0
                ? highlightTextHtml(p.note.title, activeTerms)
                : escapeHtml(p.note.title);

            return `
              <div
                role="button"
                tabindex="0"
                class="note-card project-card ${isActive ? 'active' : ''} ${isSecondary ? 'is-secondary' : ''}"
                data-project-path="${escapeHtml(p.note.pathLower)}"
              >
                <div class="note-card-title-row">
                  <div class="note-card-title">${titleHtml}</div>
                  ${badges}
                </div>
                <div class="project-card-sub">
                  ${renderPieProgressSvg(p.percent, 17)}
                  <span class="project-card-meta-text">${partsHtml.join(' · ') || 'No tasks yet'}</span>
                </div>
                ${
                  p.totalTasks > 0
                    ? `<div class="project-progress-bar" aria-label="${p.percent}% complete">
                         <div class="project-progress-fill" style="width: ${p.percent}%;"></div>
                       </div>`
                    : ''
                }
              </div>
            `;
          })
          .join('');

  return `
    <div class="list-header">
      <div class="list-header-top">
        <button type="button" class="icon-btn mobile-back-btn" id="mobile-to-sidebar" aria-label="Show sidebar">&lsaquo; Menu</button>
        <h2 class="list-heading">Projects</h2>
        <div class="list-header-actions">
          <select id="sort-select" class="sort-select" aria-label="Sort projects" title="Sort projects">
            <option value="modified-desc" ${sortOrder === 'modified-desc' ? 'selected' : ''}>Newest</option>
            <option value="modified-asc" ${sortOrder === 'modified-asc' ? 'selected' : ''}>Oldest</option>
            <option value="title-asc" ${sortOrder === 'title-asc' ? 'selected' : ''}>A &rarr; Z</option>
            <option value="title-desc" ${sortOrder === 'title-desc' ? 'selected' : ''}>Z &rarr; A</option>
          </select>
          <button type="button" id="new-note-btn" class="icon-btn compose-btn" title="New Project Note" aria-label="New project note">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
          </button>
        </div>
      </div>
      <div class="search-wrap">
        <svg class="search-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
        <input
          id="search-input"
          class="search-input"
          type="search"
          placeholder="Search projects or #tags..."
          value="${escapeHtml(searchQuery)}"
          aria-label="Search projects or tags"
          autocomplete="off"
        />
        <div id="search-tag-suggest" class="search-tag-suggest" role="listbox" aria-label="Tag suggestions" hidden></div>
      </div>
      <div class="filter-chip-row" role="group" aria-label="Project status filter">
        <button type="button" class="filter-chip ${statusFilter === 'all' ? 'active' : ''}" data-project-status="all">All</button>
        <button type="button" class="filter-chip ${statusFilter === 'active' ? 'active' : ''}" data-project-status="active">Active</button>
        <button type="button" class="filter-chip ${statusFilter === 'completed' ? 'active' : ''}" data-project-status="completed">Completed</button>
      </div>
    </div>
    <div id="sync-banner" class="sync-banner" hidden>
      <span></span>
      <button type="button" id="dismiss-banner-btn" class="icon-btn" style="padding: 0 4px;" aria-label="Dismiss">&times;</button>
    </div>
    <div class="custom-list-scroll" id="projects-list-scroll">
      ${cardsHtml}
    </div>
  `;
}

export function buildProjectSummaryBannerHtml(summary: ProjectSummary): string {
  const parts: string[] = [];
  if (summary.activeMilestone) {
    parts.push(`${summary.activeMilestone.label} ${summary.activeMilestone.status}`);
  }
  if (summary.totalTasks > 0) {
    parts.push(`${summary.doneTasks} of ${summary.totalTasks}`);
  }
  if (summary.targetDate) {
    parts.push(`Target ${formatShortDate(summary.targetDate)}`);
  }
  if (summary.span) {
    parts.push(formatRangeShort(summary.span.startDate, summary.span.endDate));
  }

  return `
    <div class="project-summary-strip">
      ${renderPieProgressSvg(summary.percent, 16)}
      <span class="project-summary-text">${escapeHtml(parts.join(' · ') || 'Project note')}</span>
      ${
        summary.totalTasks > 0
          ? `<div class="project-summary-bar" title="${summary.percent}% complete">
               <div class="project-summary-bar-fill" style="width: ${summary.percent}%;"></div>
             </div>`
          : ''
      }
    </div>
  `;
}

// =========================================================================
// 3. Global Tasks View (Middle Pane)
// =========================================================================

export type TaskFilterMode = 'active' | 'all' | 'in-progress' | 'blocked' | 'scheduled' | 'done';

export interface TasksListRenderOptions {
  tasks: IndexedTask[];
  selectedNotePath: string | null;
  searchQuery: string;
  filterMode: TaskFilterMode;
}

export function buildTasksListHtml(opts: TasksListRenderOptions): string {
  const { tasks, selectedNotePath, searchQuery, filterMode } = opts;
  const todayIso = todayPlainDate();
  const parsed = parseSearchQuery(searchQuery);
  const activeParsed = parsed.isEmpty ? null : parsed;
  const activeTerms = activeParsed ? activeParsed.includeTerms : [];

  const filtered = tasks.filter((t) => {
    if (filterMode === 'active' && t.status === 'done') return false;
    if (filterMode === 'in-progress' && t.status !== 'in-progress') return false;
    if (filterMode === 'blocked' && t.status !== 'blocked') return false;
    if (filterMode === 'scheduled' && (!t.dueDate || t.status === 'done')) return false;
    if (filterMode === 'done' && t.status !== 'done') return false;

    if (activeParsed) {
      const tagsLower = t.tags.map((tg) => tg.toLowerCase());
      if (activeParsed.requireAnyTag && tagsLower.length === 0) return false;
      for (const qTag of activeParsed.includeTags) {
        if (!tagsLower.some((tg) => tagMatchesInclude(tg, qTag))) return false;
      }
      for (const qTag of activeParsed.excludeTags) {
        if (tagsLower.some((tg) => tagMatchesExclude(tg, qTag))) return false;
      }
      const cleanLower = t.cleanText.toLowerCase();
      const titleLower = t.noteTitle.toLowerCase();
      const dueLower = t.dueDate ? t.dueDate.toLowerCase() : '';
      for (const term of activeParsed.includeTerms) {
        const hit =
          cleanLower.includes(term) ||
          titleLower.includes(term) ||
          tagsLower.some((tg) => tg.includes(term)) ||
          (dueLower && dueLower.includes(term));
        if (!hit) return false;
      }
      for (const term of activeParsed.excludeTerms) {
        const hit =
          cleanLower.includes(term) ||
          titleLower.includes(term) ||
          tagsLower.some((tg) => tg.includes(term)) ||
          (dueLower && dueLower.includes(term));
        if (hit) return false;
      }
    }
    return true;
  });

  // Sort: Blocked -> In Progress -> Overdue -> Due soon -> Unscheduled Open -> Done
  const priorityRank = (t: IndexedTask): number => {
    if (t.status === 'done') return 6;
    if (t.status === 'blocked') return 0;
    if (t.status === 'in-progress') return 1;
    if (t.dueDate && comparePlainDates(t.dueDate, todayIso) < 0) return 2;
    if (t.dueDate === todayIso) return 3;
    if (t.dueDate) return 4;
    return 5;
  };

  filtered.sort((a, b) => {
    const r = priorityRank(a) - priorityRank(b);
    if (r !== 0) return r;
    if (a.dueDate && b.dueDate && a.dueDate !== b.dueDate) {
      return a.dueDate.localeCompare(b.dueDate);
    }
    return a.noteTitle.localeCompare(b.noteTitle) || a.lineNumber - b.lineNumber;
  });

  // Group into clear sections
  const groups: Array<{ label: string; items: IndexedTask[] }> = [];
  const addToGroup = (label: string, item: IndexedTask) => {
    let g = groups.find((x) => x.label === label);
    if (!g) {
      g = { label, items: [] };
      groups.push(g);
    }
    g.items.push(item);
  };

  for (const t of filtered) {
    if (t.status === 'done') {
      addToGroup('Completed', t);
    } else if (t.status === 'blocked') {
      addToGroup('Blocked', t);
    } else if (t.status === 'in-progress') {
      addToGroup('In Progress', t);
    } else if (t.dueDate && comparePlainDates(t.dueDate, todayIso) < 0) {
      addToGroup('Overdue', t);
    } else if (t.dueDate === todayIso) {
      addToGroup('Today', t);
    } else if (t.dueDate) {
      addToGroup('Scheduled', t);
    } else {
      addToGroup('Open', t);
    }
  }

  const listBodyHtml =
    filtered.length === 0
      ? `<div class="empty-state">
           <div>
             <h2>No tasks found</h2>
             <p>${
               activeParsed
                 ? 'Try a different search query.'
                 : 'Add <code>- [ ]</code>, <code>- [/]</code>, or <code>- [!]</code> tasks in any note.'
             }</p>
           </div>
         </div>`
      : groups
          .map(
            (g) => `
          <div class="task-group">
            <div class="task-group-label">${escapeHtml(g.label)} <span class="task-group-count">${g.items.length}</span></div>
            ${g.items
              .map((t) => {
                const isSelectedNote = t.notePathLower === selectedNotePath;
                const isOverdue =
                  t.dueDate && t.status !== 'done' && comparePlainDates(t.dueDate, todayIso) < 0;
                const isToday = t.dueDate === todayIso;
                const statusBadge =
                  t.status === 'in-progress'
                    ? '<span class="task-status-pill is-progress" data-cycle-task="true">In progress</span>'
                    : t.status === 'blocked'
                      ? '<span class="task-status-pill is-blocked" data-cycle-task="true">Blocked</span>'
                      : '';
                const orderedTaskTags = orderTagsForSearch(t.tags, activeParsed);
                const tagsHtml = orderedTaskTags
                  .slice(0, activeParsed && activeParsed.includeTags.length > 0 ? 3 : 2)
                  .map((tg) => {
                    const r = renderHighlightedTagHtml(tg, activeParsed);
                    return `<span class="task-tag-pill${r.matched ? ' is-search-match' : ''}">${r.html}</span>`;
                  })
                  .join('');
                const dueHtml = t.dueDate
                  ? `<span class="task-due-pill ${isOverdue ? 'is-overdue' : isToday ? 'is-today' : ''}">@${formatShortDate(t.dueDate)}</span>`
                  : '';
                const taskTextHtml = renderTaskInlineMarkdownHtml(t.cleanText, activeTerms);
                const taskSourceHtml =
                  activeTerms.length > 0
                    ? highlightTextHtml(t.noteTitle, activeTerms)
                    : escapeHtml(t.noteTitle);

                return `
                  <div class="task-row ${t.status === 'done' ? 'is-done' : ''} ${isSelectedNote ? 'is-active-note' : ''}">
                    ${renderTaskStatusButtonHtml(t)}
                    <button
                      type="button"
                      class="task-row-body"
                      data-open-task-path="${escapeHtml(t.notePathLower)}"
                      data-open-task-line="${t.lineNumber}"
                    >
                      <span class="task-row-text">${taskTextHtml}</span>
                      <span class="task-row-meta">
                        ${statusBadge}
                        ${dueHtml}
                        ${tagsHtml}
                        <span class="task-source-label">${taskSourceHtml}</span>
                      </span>
                    </button>
                  </div>
                `;
              })
              .join('')}
          </div>
        `,
          )
          .join('');

  return `
    <div class="list-header">
      <div class="list-header-top">
        <button type="button" class="icon-btn mobile-back-btn" id="mobile-to-sidebar" aria-label="Show sidebar">&lsaquo; Menu</button>
        <h2 class="list-heading">Tasks</h2>
        <div class="list-header-actions">
          <button type="button" id="new-note-btn" class="icon-btn compose-btn" title="New Note (Cmd/Ctrl+N)" aria-label="New note">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
          </button>
        </div>
      </div>
      <div class="search-wrap">
        <svg class="search-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
        <input
          id="search-input"
          class="search-input"
          type="search"
          placeholder="Search tasks or #tags..."
          value="${escapeHtml(searchQuery)}"
          aria-label="Search tasks or tags"
          autocomplete="off"
        />
        <div id="search-tag-suggest" class="search-tag-suggest" role="listbox" aria-label="Tag suggestions" hidden></div>
      </div>
      <div class="filter-chip-row" role="group" aria-label="Task status filter">
        <button type="button" class="filter-chip ${filterMode === 'active' ? 'active' : ''}" data-task-filter="active">Active</button>
        <button type="button" class="filter-chip ${filterMode === 'in-progress' ? 'active' : ''}" data-task-filter="in-progress">In Progress</button>
        <button type="button" class="filter-chip ${filterMode === 'blocked' ? 'active' : ''}" data-task-filter="blocked">Blocked</button>
        <button type="button" class="filter-chip ${filterMode === 'scheduled' ? 'active' : ''}" data-task-filter="scheduled">Scheduled</button>
        <button type="button" class="filter-chip ${filterMode === 'done' ? 'active' : ''}" data-task-filter="done">Done</button>
        <button type="button" class="filter-chip ${filterMode === 'all' ? 'active' : ''}" data-task-filter="all">All</button>
      </div>
    </div>
    <div id="sync-banner" class="sync-banner" hidden>
      <span></span>
      <button type="button" id="dismiss-banner-btn" class="icon-btn" style="padding: 0 4px;" aria-label="Dismiss">&times;</button>
    </div>
    <div class="custom-list-scroll" id="tasks-list-scroll">
      ${listBodyHtml}
    </div>
  `;
}

// =========================================================================
// 4. Calendar View (Middle Agenda Sidebar + Right Month/Day Grid)
// =========================================================================

export interface CalendarFilters {
  showSpans: boolean;
  showTasks: boolean;
  showTargetDates: boolean;
  showCompleted: boolean;
  showGoogleEvents: boolean;
}

export interface CalendarRenderContext {
  year: number;
  month: number;
  selectedDate: string; // YYYY-MM-DD
  viewMode: 'month' | 'day';
  filters: CalendarFilters;
  spans: CalendarSpan[];
  tasks: IndexedTask[];
  targetMarkers: TargetDateMarker[];
  timeBlocks: TimeBlock[];
  googleEvents: GcalEvent[];
  gcalConnected: boolean;
  hasExternalSync: boolean;
  gcalSyncing: boolean;
  writableCalendars: Array<{ id: string; summary: string; primary: boolean }>;
  dailyNotesMap: Map<string, Note[]>;
}

function getSpanColorIndex(span: CalendarSpan, allSpans: CalendarSpan[]): number {
  const idx = allSpans.findIndex((s) => s.id === span.id);
  return idx >= 0 ? idx % 4 : 0;
}

export function buildCalendarSidebarHtml(ctx: CalendarRenderContext): string {
  const todayIso = todayPlainDate();
  const weeks = buildMonthGrid(ctx.year, ctx.month);
  const gridStart = weeks[0][0];
  const gridEnd = weeks[weeks.length - 1][6];

  // Active spans overlapping the currently visible calendar range
  const visibleSpans = ctx.spans.filter(
    (s) => comparePlainDates(s.startDate, gridEnd) <= 0 && comparePlainDates(s.endDate, gridStart) >= 0,
  );

  const spansHtml =
    visibleSpans.length === 0
      ? '<p class="cal-sidebar-empty">No active spans this month. Add <code>@YYYY-MM-DD..YYYY-MM-DD</code> or a table with Start Date &amp; Target Date.</p>'
      : visibleSpans
          .map((s) => {
            const colorIdx = getSpanColorIndex(s, ctx.spans);
            const sourceLabel = s.sourceTag ? `#${s.sourceTag}` : s.noteName;
            return `
              <button
                type="button"
                class="cal-span-card cal-span-tone-${colorIdx}"
                data-open-note-path="${escapeHtml(s.notePathLower)}"
                data-open-note-line="${s.lineNumber}"
              >
                <div class="cal-span-card-title">${escapeHtml(s.label)}</div>
                <div class="cal-span-card-meta">${escapeHtml(formatRangeShort(s.startDate, s.endDate))} · ${escapeHtml(sourceLabel)}</div>
              </button>
            `;
          })
          .join('');

  // Upcoming agenda items (from today or start of viewed month, whichever is more relevant)
  const upcomingDatesMap = new Map<
    string,
    { tasks: IndexedTask[]; targets: TargetDateMarker[]; gcalEvents: GcalEvent[] }
  >();
  const ensureDateBucket = (dateIso: string) => {
    let b = upcomingDatesMap.get(dateIso);
    if (!b) {
      b = { tasks: [], targets: [], gcalEvents: [] };
      upcomingDatesMap.set(dateIso, b);
    }
    return b;
  };

  const monthPrefix = `${String(ctx.year).padStart(4, '0')}-${String(ctx.month).padStart(2, '0')}-`;
  const agendaFloor = todayIso.startsWith(monthPrefix) ? todayIso : `${monthPrefix}01`;
  const agendaCeiling = addDays(gridEnd, 7);

  for (const t of ctx.tasks) {
    if (!t.dueDate) continue;
    if (!ctx.filters.showCompleted && t.status === 'done') continue;
    if (
      comparePlainDates(t.dueDate, agendaFloor) >= 0 &&
      comparePlainDates(t.dueDate, agendaCeiling) <= 0
    ) {
      ensureDateBucket(t.dueDate).tasks.push(t);
    }
  }
  for (const m of ctx.targetMarkers) {
    if (
      comparePlainDates(m.date, agendaFloor) >= 0 &&
      comparePlainDates(m.date, agendaCeiling) <= 0
    ) {
      ensureDateBucket(m.date).targets.push(m);
    }
  }
  if (ctx.filters.showGoogleEvents) {
    for (const ev of ctx.googleEvents) {
      if (
        comparePlainDates(ev.date, agendaFloor) >= 0 &&
        comparePlainDates(ev.date, agendaCeiling) <= 0
      ) {
        ensureDateBucket(ev.date).gcalEvents.push(ev);
      }
    }
  }

  const sortedDates = Array.from(upcomingDatesMap.keys()).sort();
  const upcomingHtml =
    sortedDates.length === 0
      ? '<p class="cal-sidebar-empty">No upcoming dated tasks or targets. Add <code>@YYYY-MM-DD</code> to any task.</p>'
      : sortedDates
          .slice(0, 14)
          .map((dateIso) => {
            const bucket = upcomingDatesMap.get(dateIso)!;
            const gcalHtml = bucket.gcalEvents
              .map((ev) => {
                const timePrefix =
                  !ev.isAllDay && ev.startMinutes !== undefined
                    ? `<span class="cal-upcoming-gcal-time">${escapeHtml(formatMinutesHHMM(ev.startMinutes))}</span>`
                    : '';
                return `
                  <button
                    type="button"
                    class="cal-upcoming-gcal"
                    data-gcal-event-id="${escapeHtml(ev.id)}"
                    data-gcal-cal-id="${escapeHtml(ev.calendarId)}"
                    title="${escapeHtml(`${ev.summary} (${ev.calendarSummary})`)}"
                  >
                    <span class="cal-gcal-dot" style="background: ${escapeHtml(ev.calendarColor)};" aria-hidden="true"></span>
                    ${timePrefix}
                    <span class="cal-upcoming-gcal-title">${escapeHtml(ev.summary)}</span>
                  </button>
                `;
              })
              .join('');
            const tasksHtml = bucket.tasks
              .map(
                (t) => `
                  <div class="cal-upcoming-task ${t.status === 'done' ? 'is-done' : ''}">
                    ${renderTaskStatusButtonHtml(t, true)}
                    <button
                      type="button"
                      class="cal-upcoming-task-label"
                      data-open-note-path="${escapeHtml(t.notePathLower)}"
                      data-open-note-line="${t.lineNumber}"
                    >${renderTaskInlineMarkdownHtml(t.cleanText)}</button>
                  </div>
                `,
              )
              .join('');
            const targetsHtml = bucket.targets
              .map(
                (m) => `
                  <button
                    type="button"
                    class="cal-upcoming-target"
                    data-open-note-path="${escapeHtml(m.notePathLower)}"
                    data-open-note-line="${m.lineNumber}"
                  >
                    <span class="cal-target-diamond" aria-hidden="true">&#9670;</span>
                    <span>${escapeHtml(m.label)}</span>
                  </button>
                `,
              )
              .join('');

            return `
              <div class="cal-upcoming-group">
                <button type="button" class="cal-upcoming-date-heading" data-cal-select-day="${dateIso}">
                  ${escapeHtml(formatWeekdayShortDate(dateIso, todayIso))}
                </button>
                ${gcalHtml}
                ${tasksHtml}
                ${targetsHtml}
              </div>
            `;
          })
          .join('');

  return `
    <div class="cal-sidebar-header">
      <button type="button" class="icon-btn mobile-back-btn" id="mobile-to-sidebar" aria-label="Show sidebar">&lsaquo; Menu</button>
      <h2 class="cal-sidebar-month">${escapeHtml(formatMonthYear(ctx.year, ctx.month))}</h2>
      <div class="cal-sidebar-nav">
        <button type="button" class="icon-btn" id="cal-prev-month" aria-label="Previous month">&lsaquo;</button>
        <button type="button" class="icon-btn" id="cal-next-month" aria-label="Next month">&rsaquo;</button>
        <button type="button" class="cal-today-btn" id="cal-today-btn">Today</button>
      </div>
    </div>
    <div id="sync-banner" class="sync-banner" hidden>
      <span></span>
      <button type="button" id="dismiss-banner-btn" class="icon-btn" style="padding: 0 4px;" aria-label="Dismiss">&times;</button>
    </div>
    <div class="cal-sidebar-scroll">
      <div class="cal-sidebar-section-label">Active Spans</div>
      <div class="cal-spans-list">
        ${spansHtml}
      </div>
      <div class="cal-sidebar-section-label">Upcoming</div>
      <div class="cal-upcoming-list">
        ${upcomingHtml}
      </div>
    </div>
  `;
}

interface WeekSpanPlacement {
  span: CalendarSpan;
  startCol: number; // 1..7
  spanCols: number; // 1..7
  lane: number;
  startsInWeek: boolean;
  endsInWeek: boolean;
  colorIdx: number;
}

function packWeekSpans(
  week: string[],
  spans: CalendarSpan[],
  allSpans: CalendarSpan[],
): { placements: WeekSpanPlacement[]; laneCount: number } {
  const weekStart = week[0];
  const weekEnd = week[6];
  const overlapping = spans.filter(
    (s) => comparePlainDates(s.startDate, weekEnd) <= 0 && comparePlainDates(s.endDate, weekStart) >= 0,
  );

  // Sort longer/earlier spans first for clean horizontal continuity
  overlapping.sort(
    (a, b) =>
      a.startDate.localeCompare(b.startDate) ||
      diffDays(b.startDate, b.endDate) - diffDays(a.startDate, a.endDate) ||
      a.label.localeCompare(b.label),
  );

  const laneEnds: number[] = [];
  const placements: WeekSpanPlacement[] = [];

  for (const span of overlapping) {
    const clampedStart = comparePlainDates(span.startDate, weekStart) < 0 ? weekStart : span.startDate;
    const clampedEnd = comparePlainDates(span.endDate, weekEnd) > 0 ? weekEnd : span.endDate;
    const startCol = diffDays(weekStart, clampedStart) + 1;
    const endCol = diffDays(weekStart, clampedEnd) + 1;
    const spanCols = Math.max(1, endCol - startCol + 1);

    let lane = laneEnds.findIndex((end) => end < startCol);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(endCol);
    } else {
      laneEnds[lane] = endCol;
    }

    placements.push({
      span,
      startCol,
      spanCols,
      lane,
      startsInWeek: comparePlainDates(span.startDate, weekStart) >= 0,
      endsInWeek: comparePlainDates(span.endDate, weekEnd) <= 0,
      colorIdx: getSpanColorIndex(span, allSpans),
    });
  }

  return { placements, laneCount: laneEnds.length };
}

export function buildCalendarMainHtml(ctx: CalendarRenderContext): string {
  const todayIso = todayPlainDate();
  const selectedParts = parsePlainDate(ctx.selectedDate);
  const todayParts = parsePlainDate(todayIso);
  const dayBreadcrumb =
    selectedParts && todayParts && selectedParts.year !== todayParts.year
      ? `${formatShortDate(ctx.selectedDate)}, ${selectedParts.year}`
      : formatShortDate(ctx.selectedDate);
  const breadcrumbTitle =
    ctx.viewMode === 'month' ? formatMonthYear(ctx.year, ctx.month) : dayBreadcrumb;

  const headerHtml = `
    <div class="cal-main-header">
      <div class="cal-main-title-group">
        <button type="button" class="icon-btn mobile-back-btn" id="mobile-to-list" aria-label="Back to agenda">&lsaquo; Agenda</button>
        <span class="cal-breadcrumb-root">Calendar</span>
        <span class="cal-breadcrumb-sep" aria-hidden="true">/</span>
        <span class="cal-breadcrumb-current">${escapeHtml(breadcrumbTitle)}</span>
      </div>
      <div class="cal-main-actions">
        ${
          ctx.gcalConnected
            ? `
              <button type="button" id="cal-new-gcal-event-btn" class="cal-filters-btn" title="Create Google Calendar event">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
                <span>Event</span>
              </button>
            `
            : ''
        }
        ${
          ctx.hasExternalSync
            ? `
              <button type="button" id="cal-gcal-sync-btn" class="cal-filters-btn ${ctx.gcalSyncing ? 'is-syncing' : ''}" title="Sync Google Calendar &amp; iCal feeds now" ${ctx.gcalSyncing ? 'disabled' : ''}>
                <svg class="cal-gcal-sync-icon" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>
                <span>${ctx.gcalSyncing ? 'Syncing…' : 'Sync'}</span>
              </button>
            `
            : ''
        }
        <div class="segmented" role="group" aria-label="Calendar view mode">
          <button type="button" data-cal-view="month" class="${ctx.viewMode === 'month' ? 'active' : ''}">Month</button>
          <button type="button" data-cal-view="day" class="${ctx.viewMode === 'day' ? 'active' : ''}">Day</button>
        </div>
        <button
          type="button"
          id="cal-filters-trigger"
          class="cal-filters-btn"
          popovertarget="cal-filters-popover"
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="4" y1="6" x2="20" y2="6"/><line x1="7" y1="12" x2="17" y2="12"/><line x1="10" y1="18" x2="14" y2="18"/></svg>
          <span>Filters</span>
        </button>
        <div id="cal-filters-popover" popover="auto" class="cal-filters-popover">
          <div class="cal-filters-title">Show on Calendar</div>
          <label class="cal-filter-option">
            <input type="checkbox" data-cal-filter="showGoogleEvents" ${ctx.filters.showGoogleEvents ? 'checked' : ''} />
            <span>Google &amp; iCal Events</span>
          </label>
          <label class="cal-filter-option">
            <input type="checkbox" data-cal-filter="showSpans" ${ctx.filters.showSpans ? 'checked' : ''} />
            <span>Calendar Spans</span>
          </label>
          <label class="cal-filter-option">
            <input type="checkbox" data-cal-filter="showTasks" ${ctx.filters.showTasks ? 'checked' : ''} />
            <span>Tasks</span>
          </label>
          <label class="cal-filter-option">
            <input type="checkbox" data-cal-filter="showTargetDates" ${ctx.filters.showTargetDates ? 'checked' : ''} />
            <span>Target Dates</span>
          </label>
          <label class="cal-filter-option">
            <input type="checkbox" data-cal-filter="showCompleted" ${ctx.filters.showCompleted ? 'checked' : ''} />
            <span>Completed Tasks</span>
          </label>
        </div>
      </div>
    </div>
  `;

  if (ctx.viewMode === 'day') {
    return `${headerHtml}${buildCalendarDayViewHtml(ctx, todayIso)}`;
  }

  return `${headerHtml}${buildCalendarMonthGridHtml(ctx, todayIso)}`;
}

function buildCalendarMonthGridHtml(ctx: CalendarRenderContext, todayIso: string): string {
  const weeks = buildMonthGrid(ctx.year, ctx.month);
  const monthPrefix = `${String(ctx.year).padStart(4, '0')}-${String(ctx.month).padStart(2, '0')}-`;

  // Group tasks & target markers by date for O(1) lookup
  const tasksByDate = new Map<string, IndexedTask[]>();
  if (ctx.filters.showTasks) {
    for (const t of ctx.tasks) {
      if (!t.dueDate) continue;
      if (!ctx.filters.showCompleted && t.status === 'done') continue;
      let arr = tasksByDate.get(t.dueDate);
      if (!arr) {
        arr = [];
        tasksByDate.set(t.dueDate, arr);
      }
      arr.push(t);
    }
  }

  const targetsByDate = new Map<string, TargetDateMarker[]>();
  if (ctx.filters.showTargetDates) {
    for (const m of ctx.targetMarkers) {
      let arr = targetsByDate.get(m.date);
      if (!arr) {
        arr = [];
        targetsByDate.set(m.date, arr);
      }
      arr.push(m);
    }
  }

  const gcalByDate = new Map<string, GcalEvent[]>();
  if (ctx.filters.showGoogleEvents && ctx.googleEvents.length > 0) {
    const gridStart = weeks[0][0];
    const gridEnd = weeks[weeks.length - 1][6];
    for (const ev of ctx.googleEvents) {
      if (comparePlainDates(ev.endDate, gridStart) < 0 || comparePlainDates(ev.date, gridEnd) > 0) {
        continue;
      }
      const startIso = comparePlainDates(ev.date, gridStart) < 0 ? gridStart : ev.date;
      const endIso = comparePlainDates(ev.endDate, gridEnd) > 0 ? gridEnd : ev.endDate;
      let cursor = startIso;
      let guard = 0;
      while (comparePlainDates(cursor, endIso) <= 0 && guard < 42) {
        let arr = gcalByDate.get(cursor);
        if (!arr) {
          arr = [];
          gcalByDate.set(cursor, arr);
        }
        arr.push(ev);
        if (!ev.isAllDay) break;
        cursor = addDays(cursor, 1);
        guard++;
      }
    }
  }

  const weeksHtml = weeks
    .map((week) => {
      const { placements, laneCount } = ctx.filters.showSpans
        ? packWeekSpans(week, ctx.spans, ctx.spans)
        : { placements: [], laneCount: 0 };

      const visibleLanes = Math.min(laneCount, 3);
      const spanBarsHtml = placements
        .filter((p) => p.lane < 3)
        .map((p) => {
          const classes = [
            'cal-span-bar',
            `cal-span-tone-${p.colorIdx}`,
            p.startsInWeek ? 'is-start' : 'is-cont-left',
            p.endsInWeek ? 'is-end' : 'is-cont-right',
          ].join(' ');
          return `
            <button
              type="button"
              class="${classes}"
              style="grid-column: ${p.startCol} / span ${p.spanCols}; grid-row: ${p.lane + 1};"
              data-open-note-path="${escapeHtml(p.span.notePathLower)}"
              data-open-note-line="${p.span.lineNumber}"
              title="${escapeHtml(`${p.span.label} (${formatRangeShort(p.span.startDate, p.span.endDate)})`)}"
            >
              <span class="cal-span-bar-label">${escapeHtml(p.span.label)}</span>
              ${p.endsInWeek ? '<span class="cal-span-end-tick" aria-hidden="true"></span>' : ''}
            </button>
          `;
        })
        .join('');

      const dayHeadersHtml = week
        .map((iso) => {
          const inMonth = iso.startsWith(monthPrefix);
          const dayNum = Number(iso.slice(8, 10));
          const isToday = iso === todayIso;
          const isSelected = iso === ctx.selectedDate;
          const dailyNotes = ctx.dailyNotesMap.get(iso);
          return `
            <div class="cal-day-head ${inMonth ? '' : 'is-outside'} ${isSelected ? 'is-selected' : ''}" data-cal-select-day="${iso}">
              <button type="button" class="cal-day-num ${isToday ? 'is-today' : ''}" data-cal-open-day="${iso}" aria-label="${formatFullDate(iso)}">${dayNum}</button>
              ${
                dailyNotes && dailyNotes.length > 0
                  ? `<button type="button" class="cal-daily-dot" data-open-note-path="${escapeHtml(dailyNotes[0].pathLower)}" title="Daily note: ${escapeHtml(dailyNotes[0].title)}" aria-label="Open daily note ${escapeHtml(dailyNotes[0].title)}"></button>`
                  : ''
              }
            </div>
          `;
        })
        .join('');

      const dayBodiesHtml = week
        .map((iso) => {
          const inMonth = iso.startsWith(monthPrefix);
          const dayTasks = tasksByDate.get(iso) ?? [];
          const dayTargets = targetsByDate.get(iso) ?? [];
          const dayGcal = gcalByDate.get(iso) ?? [];

          const gcalItemsHtml = dayGcal
            .slice(0, 2)
            .map((ev) => {
              const timeStr =
                !ev.isAllDay && ev.startMinutes !== undefined
                  ? `${formatMinutesHHMM(ev.startMinutes)} `
                  : '';
              return `
                <button
                  type="button"
                  class="cal-cell-gcal-event ${ev.isAllDay ? 'is-allday' : ''}"
                  style="--gcal-color: ${escapeHtml(ev.calendarColor)};"
                  data-gcal-event-id="${escapeHtml(ev.id)}"
                  data-gcal-cal-id="${escapeHtml(ev.calendarId)}"
                  title="${escapeHtml(`${timeStr}${ev.summary} · ${ev.calendarSummary}`)}"
                >
                  <span class="cal-gcal-dot" style="background: ${escapeHtml(ev.calendarColor)};" aria-hidden="true"></span>
                  <span class="cal-cell-gcal-text">${timeStr ? `<span class="cal-cell-gcal-time">${escapeHtml(timeStr)}</span>` : ''}${escapeHtml(ev.summary)}</span>
                </button>
              `;
            })
            .join('');

          const maxTasks = dayGcal.length > 0 ? 2 : 3;
          const taskItemsHtml = dayTasks
            .slice(0, maxTasks)
            .map(
              (t) => `
                <div class="cal-cell-task ${t.status === 'done' ? 'is-done' : ''}">
                  ${renderTaskStatusButtonHtml(t, true)}
                  <button
                    type="button"
                    class="cal-cell-task-text"
                    data-open-note-path="${escapeHtml(t.notePathLower)}"
                    data-open-note-line="${t.lineNumber}"
                    title="${escapeHtml(`${t.cleanText} — ${t.noteTitle}`)}"
                  >${renderTaskInlineMarkdownHtml(t.cleanText)}</button>
                </div>
              `,
            )
            .join('');

          const targetItemsHtml = dayTargets
            .slice(0, 2)
            .map(
              (m) => `
                <button
                  type="button"
                  class="cal-cell-target"
                  data-open-note-path="${escapeHtml(m.notePathLower)}"
                  data-open-note-line="${m.lineNumber}"
                  title="${escapeHtml(m.label)}"
                ><span class="cal-target-diamond" aria-hidden="true">&#9670;</span> ${escapeHtml(m.label)}</button>
              `,
            )
            .join('');

          const overflowCount =
            Math.max(0, dayGcal.length - 2) +
            Math.max(0, dayTasks.length - maxTasks) +
            Math.max(0, dayTargets.length - 2);
          const overflowHtml =
            overflowCount > 0
              ? `<button type="button" class="cal-cell-more" data-cal-open-day="${iso}">+${overflowCount} more</button>`
              : '';

          return `
            <div class="cal-day-body ${inMonth ? '' : 'is-outside'}" data-cal-cell-date="${iso}">
              ${gcalItemsHtml}
              ${taskItemsHtml}
              ${targetItemsHtml}
              ${overflowHtml}
            </div>
          `;
        })
        .join('');

      return `
        <div class="cal-week-row">
          <div class="cal-week-day-headers">${dayHeadersHtml}</div>
          ${
            visibleLanes > 0
              ? `<div class="cal-week-spans" style="grid-template-rows: repeat(${visibleLanes}, 22px);">${spanBarsHtml}</div>`
              : ''
          }
          <div class="cal-week-day-bodies">${dayBodiesHtml}</div>
        </div>
      `;
    })
    .join('');

  return `
    <div class="cal-month-wrap">
      <div class="cal-weekday-bar" aria-hidden="true">
        <div>Sun</div><div>Mon</div><div>Tue</div><div>Wed</div><div>Thu</div><div>Fri</div><div>Sat</div>
      </div>
      <div class="cal-weeks-grid">
        ${weeksHtml}
      </div>
    </div>
  `;
}

export function buildCalendarDayPillsHtml(ctx: CalendarRenderContext, dateIso: string): string {
  const daySpans = ctx.filters.showSpans
    ? ctx.spans.filter(
        (s) => comparePlainDates(s.startDate, dateIso) <= 0 && comparePlainDates(s.endDate, dateIso) >= 0,
      )
    : [];
  const dayTargets = ctx.filters.showTargetDates
    ? ctx.targetMarkers.filter((m) => m.date === dateIso)
    : [];
  const dayAllDayGcal = ctx.filters.showGoogleEvents
    ? ctx.googleEvents.filter(
        (ev) =>
          ev.isAllDay &&
          comparePlainDates(ev.date, dateIso) <= 0 &&
          comparePlainDates(ev.endDate, dateIso) >= 0,
      )
    : [];

  if (daySpans.length === 0 && dayTargets.length === 0 && dayAllDayGcal.length === 0) return '';

  const gcalPills = dayAllDayGcal
    .map((ev) => {
      const isMultiDay = comparePlainDates(ev.endDate, ev.date) > 0;
      return `
        <button
          type="button"
          class="cal-day-gcal-pill"
          style="--gcal-color: ${escapeHtml(ev.calendarColor)};"
          data-gcal-event-id="${escapeHtml(ev.id)}"
          data-gcal-cal-id="${escapeHtml(ev.calendarId)}"
          title="${escapeHtml(`${ev.summary} · ${ev.calendarSummary}${isMultiDay ? ` (${formatRangeShort(ev.date, ev.endDate)})` : ' (All day)'}`)}"
        >
          <span class="cal-gcal-dot" style="background: ${escapeHtml(ev.calendarColor)};" aria-hidden="true"></span>
          <span class="cal-day-gcal-name">${escapeHtml(ev.summary)}</span>
          ${
            isMultiDay
              ? `<span class="cal-day-span-sep" aria-hidden="true">&middot;</span><span class="cal-day-span-range">${escapeHtml(formatRangeShort(ev.date, ev.endDate))}</span>`
              : ''
          }
        </button>
      `;
    })
    .join('');

  const spanPills = daySpans
    .map((s) => {
      const colorIdx = getSpanColorIndex(s, ctx.spans);
      return `
        <button
          type="button"
          class="cal-day-span-pill cal-span-tone-${colorIdx}"
          data-open-note-path="${escapeHtml(s.notePathLower)}"
          data-open-note-line="${s.lineNumber}"
          title="${escapeHtml(`${s.label} · ${s.noteTitle}`)}"
        >
          <span class="cal-day-span-dot" aria-hidden="true"></span>
          <span class="cal-day-span-name">${escapeHtml(s.label)}</span>
          <span class="cal-day-span-sep" aria-hidden="true">&middot;</span>
          <span class="cal-day-span-range">${escapeHtml(formatRangeShort(s.startDate, s.endDate))}</span>
        </button>
      `;
    })
    .join('');

  const targetPills = dayTargets
    .map(
      (m) => `
        <button
          type="button"
          class="cal-day-target-pill"
          data-open-note-path="${escapeHtml(m.notePathLower)}"
          data-open-note-line="${m.lineNumber}"
          title="${escapeHtml(`${m.label} · ${m.noteTitle}`)}"
        >
          <span class="cal-target-diamond" aria-hidden="true">&#9670;</span>
          <span class="cal-day-target-name">${escapeHtml(m.label)}</span>
        </button>
      `,
    )
    .join('');

  return `<div class="cal-day-pills">${gcalPills}${spanPills}${targetPills}</div>`;
}

export function buildCalendarDayTasksHtml(ctx: CalendarRenderContext, dateIso: string): string {
  const dayTasks = ctx.filters.showTasks
    ? ctx.tasks.filter(
        (t) => t.dueDate === dateIso && (ctx.filters.showCompleted || t.status !== 'done'),
      )
    : [];
  const shortDate = formatShortDate(dateIso);

  const listOrEmptyHtml =
    dayTasks.length === 0
      ? `
        <div class="cal-day-tasks-empty-row" id="cal-day-tasks-empty-row">
          <span class="cal-day-tasks-empty-text">No tasks due</span>
          <span class="cal-day-dot-sep" aria-hidden="true">&middot;</span>
          <button type="button" class="cal-day-add-task-trigger" id="cal-day-add-task-btn">+ Add task</button>
        </div>
      `
      : `
        <div class="cal-day-tasks-list">
          ${dayTasks
            .map(
              (t) => `
                <div class="cal-day-task-row ${t.status === 'done' ? 'is-done' : ''}">
                  ${renderTaskStatusButtonHtml(t)}
                  <button
                    type="button"
                    class="cal-day-task-body"
                    data-open-note-path="${escapeHtml(t.notePathLower)}"
                    data-open-note-line="${t.lineNumber}"
                  >
                    <span class="cal-day-task-text">${renderTaskInlineMarkdownHtml(t.cleanText)}</span>
                    <span class="cal-day-task-meta">
                      ${t.tags.slice(0, 2).map((tg) => `<span class="task-tag-pill">#${escapeHtml(tg)}</span>`).join('')}
                      <span class="cal-day-task-source">${escapeHtml(t.noteTitle)}</span>
                    </span>
                  </button>
                </div>
              `,
            )
            .join('')}
        </div>
        <div class="cal-day-tasks-footer">
          <button type="button" class="cal-day-add-task-trigger" id="cal-day-add-task-btn">+ Add task</button>
        </div>
      `;

  return `
    ${listOrEmptyHtml}
    <form class="cal-day-add-task-form" id="cal-day-add-task-form" hidden>
      <span class="cal-day-add-task-circle" aria-hidden="true"></span>
      <label class="visually-hidden" for="cal-day-new-task-input">New task due ${escapeHtml(shortDate)}</label>
      <input
        id="cal-day-new-task-input"
        name="taskText"
        type="text"
        class="cal-day-add-task-input"
        placeholder="Add a task for ${escapeHtml(shortDate)}..."
        autocomplete="off"
        enterkeyhint="done"
      />
      <button type="submit" class="cal-day-add-task-submit">Add</button>
      <button type="button" class="cal-day-add-task-cancel" id="cal-day-add-task-cancel">Cancel</button>
    </form>
  `;
}

export function buildCalendarDayNoteFooterHtml(dailyNotes: Note[], saveStateText = ''): string {
  if (dailyNotes.length === 0 && !saveStateText) return '';
  const primary = dailyNotes[0];
  const extras = dailyNotes.slice(1);
  return `
    ${
      primary
        ? `<button type="button" class="cal-day-note-link" data-open-note-path="${escapeHtml(primary.pathLower)}" title="Open ${escapeHtml(primary.pathDisplay)} in full editor">
             <span>${escapeHtml(primary.name)}</span>
             <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17L17 7"/><path d="M7 7h10v10"/></svg>
           </button>`
        : ''
    }
    ${extras
      .map(
        (n) => `
          <button type="button" class="cal-day-note-link" data-open-note-path="${escapeHtml(n.pathLower)}" title="Open linked note ${escapeHtml(n.pathDisplay)}">
            <span>${escapeHtml(n.title)}</span>
          </button>
        `,
      )
      .join('')}
    ${saveStateText ? `<span class="cal-day-save-status" id="cal-day-save-status" role="status">${escapeHtml(saveStateText)}</span>` : '<span class="cal-day-save-status" id="cal-day-save-status" role="status"></span>'}
  `;
}

type TimelineEntry =
  | {
      kind: 'block';
      startMinutes: number;
      endMinutes: number;
      sortOrder: number;
      block: TimeBlock;
    }
  | {
      kind: 'gcal';
      startMinutes: number;
      endMinutes: number;
      sortOrder: number;
      event: GcalEvent;
    };

interface PlacedTimelineEntry {
  entry: TimelineEntry;
  col: number;
  colCount: number;
  toneIdx: number;
}

const TIMELINE_HOUR_HEIGHT = 52;

function assignTimelineLayout(entries: TimelineEntry[]): PlacedTimelineEntry[] {
  if (entries.length === 0) return [];
  const sorted = [...entries].sort(
    (a, b) =>
      a.startMinutes - b.startMinutes ||
      b.endMinutes - a.endMinutes ||
      a.sortOrder - b.sortOrder,
  );

  // Partition into overlap clusters so each cluster computes its own column count
  const clusters: TimelineEntry[][] = [];
  let currentCluster: TimelineEntry[] = [];
  let clusterEnd = -1;

  for (const item of sorted) {
    if (currentCluster.length === 0 || item.startMinutes < clusterEnd) {
      currentCluster.push(item);
      clusterEnd = Math.max(clusterEnd, item.endMinutes);
    } else {
      clusters.push(currentCluster);
      currentCluster = [item];
      clusterEnd = item.endMinutes;
    }
  }
  if (currentCluster.length > 0) clusters.push(currentCluster);

  const placed: PlacedTimelineEntry[] = [];
  let toneCounter = 0;

  for (const cluster of clusters) {
    const colEnds: number[] = [];
    const clusterPlaced: { entry: TimelineEntry; col: number; toneIdx: number }[] = [];

    for (const entry of cluster) {
      let col = colEnds.findIndex((end) => end <= entry.startMinutes);
      if (col === -1) {
        col = colEnds.length;
        colEnds.push(entry.endMinutes);
      } else {
        colEnds[col] = entry.endMinutes;
      }
      clusterPlaced.push({ entry, col, toneIdx: toneCounter++ % 4 });
    }

    const colCount = Math.max(1, colEnds.length);
    for (const item of clusterPlaced) {
      placed.push({ ...item, colCount });
    }
  }

  return placed;
}

function renderTimeBlockTaskCheckbox(block: TimeBlock): string {
  if (!block.status) return '';
  const statusClass =
    block.status === 'done'
      ? 'is-done'
      : block.status === 'in-progress'
        ? 'is-progress'
        : block.status === 'blocked'
          ? 'is-blocked'
          : 'is-open';

  let inner = '';
  if (block.status === 'done') {
    inner =
      '<svg width="9" height="9" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M2.5 6.3L4.9 8.7L9.5 3.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  } else if (block.status === 'in-progress') {
    inner =
      '<svg width="9" height="9" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M6 1.5A4.5 4.5 0 0 1 6 10.5Z" fill="currentColor"/></svg>';
  } else if (block.status === 'blocked') {
    inner =
      '<svg width="9" height="9" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M6 2.8v3.6M6 8.8h.01" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  }

  const label =
    block.status === 'done'
      ? `Mark "${block.title}" incomplete`
      : `Mark "${block.title}" complete`;

  return `<button
    type="button"
    class="task-check-btn is-compact cal-tb-check ${statusClass}"
    data-toggle-task-path="${escapeHtml(block.notePathLower)}"
    data-toggle-task-line="${block.lineNumber}"
    data-toggle-task-status="${block.status}"
    title="${escapeHtml(label)}"
    aria-label="${escapeHtml(label)}"
  >${inner}</button>`;
}

export function buildCalendarDayScheduleHtml(
  ctx: CalendarRenderContext,
  dateIso: string,
): string {
  const todayIso = todayPlainDate();
  const isToday = dateIso === todayIso;
  const dayBlocks = ctx.timeBlocks.filter(
    (b) => b.date === dateIso && (ctx.filters.showCompleted || b.status !== 'done'),
  );
  const dayGcalTimed = ctx.filters.showGoogleEvents
    ? ctx.googleEvents.filter(
        (ev) =>
          !ev.isAllDay &&
          ev.date === dateIso &&
          ev.startMinutes !== undefined &&
          ev.endMinutes !== undefined,
      )
    : [];

  const timelineEntries: TimelineEntry[] = [
    ...dayBlocks.map(
      (block): TimelineEntry => ({
        kind: 'block',
        startMinutes: block.startMinutes,
        endMinutes: block.endMinutes,
        sortOrder: block.lineNumber,
        block,
      }),
    ),
    ...dayGcalTimed.map(
      (event, idx): TimelineEntry => ({
        kind: 'gcal',
        startMinutes: event.startMinutes!,
        endMinutes: event.endMinutes!,
        sortOrder: 100000 + idx,
        event,
      }),
    ),
  ];

  // Compute total scheduled minutes (simple sum of block + meeting durations)
  const totalMinutes = timelineEntries.reduce(
    (sum, item) => sum + (item.endMinutes - item.startMinutes),
    0,
  );

  // Visible hour window: default 06:00–22:00, auto-expanding if blocks fall outside
  let startHour = 6;
  let endHour = 22;
  for (const item of timelineEntries) {
    startHour = Math.min(startHour, Math.floor(item.startMinutes / 60));
    endHour = Math.max(endHour, Math.ceil(item.endMinutes / 60));
  }
  startHour = Math.max(0, startHour);
  endHour = Math.min(24, Math.max(startHour + 1, endHour));

  const totalHours = endHour - startHour;
  const gridHeightPx = totalHours * TIMELINE_HOUR_HEIGHT;
  const placed = assignTimelineLayout(timelineEntries);

  // Hour slot rows
  const slotsHtml: string[] = [];
  for (let h = startHour; h < endHour; h++) {
    const label = `${String(h).padStart(2, '0')}:00`;
    const topPx = (h - startHour) * TIMELINE_HOUR_HEIGHT;
    slotsHtml.push(`
      <button
        type="button"
        class="cal-timeline-hour"
        style="top: ${topPx}px; height: ${TIMELINE_HOUR_HEIGHT}px;"
        data-cal-slot-hour="${h}"
        title="Add time block at ${label}"
      >
        <span class="cal-timeline-hour-label">${label}</span>
        <span class="cal-timeline-hour-line" aria-hidden="true"></span>
      </button>
    `);
  }

  // Current time indicator when viewing Today
  let nowLineHtml = '';
  if (isToday) {
    const now = new Date();
    const nowMinutes = now.getHours() * 60 + now.getMinutes();
    if (nowMinutes >= startHour * 60 && nowMinutes <= endHour * 60) {
      const topPx = ((nowMinutes - startHour * 60) / 60) * TIMELINE_HOUR_HEIGHT;
      nowLineHtml = `
        <div class="cal-timeline-now" style="top: ${topPx.toFixed(1)}px;" aria-hidden="true">
          <span class="cal-timeline-now-dot"></span>
          <span class="cal-timeline-now-bar"></span>
        </div>
      `;
    }
  }

  // Positioned time block & Google Calendar event cards
  const blocksHtml = placed
    .map(({ entry, col, colCount, toneIdx }) => {
      const duration = entry.endMinutes - entry.startMinutes;
      const topPx = ((entry.startMinutes - startHour * 60) / 60) * TIMELINE_HOUR_HEIGHT;
      const rawHeightPx = (duration / 60) * TIMELINE_HOUR_HEIGHT - 2;
      const heightPx = Math.max(22, rawHeightPx);
      const isCompact = heightPx < 38;
      const widthPct = 100 / colCount;
      const leftPct = col * widthPct;
      const compactClass = isCompact ? ' is-compact' : '';
      const durationText = formatDurationLabel(duration);

      if (entry.kind === 'gcal') {
        const ev = entry.event;
        const timeRange = `${formatMinutesHHMM(entry.startMinutes)}–${formatMinutesHHMM(entry.endMinutes)}`;
        return `
          <div
            class="cal-time-block is-gcal${compactClass}"
            style="--gcal-color: ${escapeHtml(ev.calendarColor)}; top: ${topPx.toFixed(1)}px; height: ${heightPx.toFixed(1)}px; left: calc(${leftPct.toFixed(2)}% + 2px); width: calc(${widthPct.toFixed(2)}% - 4px);"
            title="${escapeHtml(`${timeRange} (${durationText}) · ${ev.summary} (${ev.calendarSummary})`)}"
          >
            <button
              type="button"
              class="cal-time-block-btn"
              data-gcal-event-id="${escapeHtml(ev.id)}"
              data-gcal-cal-id="${escapeHtml(ev.calendarId)}"
            >
              <span class="cal-time-block-time">${escapeHtml(timeRange)}</span>
              <span class="cal-time-block-title">${escapeHtml(ev.summary)}</span>
              ${
                !isCompact && ev.location
                  ? `<span class="cal-time-block-tags"><span class="cal-time-block-tag">${escapeHtml(ev.location)}</span></span>`
                  : ''
              }
            </button>
          </div>
        `;
      }

      const block = entry.block;
      const doneClass = block.status === 'done' ? ' is-done' : '';
      const checkHtml = renderTimeBlockTaskCheckbox(block);
      const timeRange = `${block.startLabel}–${block.endLabel}`;

      return `
        <div
          class="cal-time-block cal-tb-tone-${toneIdx}${doneClass}${compactClass}"
          style="top: ${topPx.toFixed(1)}px; height: ${heightPx.toFixed(1)}px; left: calc(${leftPct.toFixed(2)}% + 2px); width: calc(${widthPct.toFixed(2)}% - 4px);"
          title="${escapeHtml(`${timeRange} (${durationText}) · ${block.title}`)}"
        >
          ${checkHtml}
          <button
            type="button"
            class="cal-time-block-btn"
            data-cal-block-path="${escapeHtml(block.notePathLower)}"
            data-cal-block-line="${block.lineNumber}"
          >
            <span class="cal-time-block-time">${escapeHtml(timeRange)}</span>
            <span class="cal-time-block-title">${escapeHtml(block.title)}</span>
            ${
              !isCompact && block.tags.length > 0
                ? `<span class="cal-time-block-tags">${block.tags
                    .slice(0, 2)
                    .map((tg) => `<span class="cal-time-block-tag">#${escapeHtml(tg)}</span>`)
                    .join('')}</span>`
                : ''
            }
          </button>
        </div>
      `;
    })
    .join('');

  const defaultStartHour = Math.min(22, Math.max(6, new Date().getHours()));
  const defaultStart = formatMinutesHHMM(defaultStartHour * 60);
  const defaultEnd = formatMinutesHHMM(Math.min(24 * 60, (defaultStartHour + 1) * 60));

  return `
    <div class="cal-schedule-header">
      <div class="cal-schedule-title-wrap">
        <h2 class="cal-schedule-title">Schedule</h2>
        ${
          totalMinutes > 0
            ? `<span class="cal-schedule-total" title="${timelineEntries.length} item${timelineEntries.length === 1 ? '' : 's'} scheduled">${escapeHtml(formatDurationLabel(totalMinutes))}</span>`
            : ''
        }
      </div>
      <div class="cal-schedule-header-actions">
        ${
          ctx.gcalConnected
            ? '<button type="button" class="cal-day-add-task-trigger" id="cal-day-add-gcal-btn">+ Event</button>'
            : ''
        }
        <button type="button" class="cal-day-add-task-trigger" id="cal-day-add-block-btn">+ Block</button>
      </div>
    </div>

    <form class="cal-day-add-block-form" id="cal-day-add-block-form" hidden>
      <div class="cal-day-block-time-row">
        <label class="visually-hidden" for="cal-day-block-start">Start time</label>
        <input id="cal-day-block-start" name="startTime" type="time" value="${defaultStart}" required />
        <span class="cal-day-block-time-sep" aria-hidden="true">&ndash;</span>
        <label class="visually-hidden" for="cal-day-block-end">End time</label>
        <input id="cal-day-block-end" name="endTime" type="time" value="${defaultEnd}" required />
      </div>
      <label class="visually-hidden" for="cal-day-block-title">Activity</label>
      <input
        id="cal-day-block-title"
        name="title"
        type="text"
        class="cal-day-add-block-input"
        placeholder="e.g. Commute, Deep work..."
        autocomplete="off"
        enterkeyhint="done"
        required
      />
      ${
        ctx.gcalConnected && ctx.writableCalendars.length > 1
          ? `
            <select id="cal-day-block-calendar" name="calendarId" class="select-input cal-day-block-cal-select" aria-label="Sync to Google Calendar">
              <option value="">Auto calendar (by tag/default)</option>
              ${ctx.writableCalendars
                .map(
                  (c) =>
                    `<option value="${escapeHtml(c.id)}">${escapeHtml(c.summary)}${c.primary ? ' (Primary)' : ''}</option>`,
                )
                .join('')}
            </select>
          `
          : ''
      }
      <p class="cal-day-block-error" id="cal-day-block-error" hidden></p>
      <div class="cal-day-block-actions">
        <button type="submit" class="cal-day-add-task-submit">Add</button>
        <button type="button" class="cal-day-add-task-cancel" id="cal-day-add-block-cancel">Cancel</button>
      </div>
    </form>

    ${
      timelineEntries.length === 0
        ? '<p class="cal-schedule-hint">Write <code>08:00-09:00: Commute</code> in your daily note, or click any hour slot below.</p>'
        : ''
    }

    <div class="cal-timeline-scroll">
      <div class="cal-timeline-grid" style="height: ${gridHeightPx}px;">
        ${slotsHtml.join('')}
        ${nowLineHtml}
        <div class="cal-timeline-blocks-layer">
          ${blocksHtml}
        </div>
      </div>
    </div>
  `;
}

function buildCalendarDayViewHtml(ctx: CalendarRenderContext, todayIso: string): string {
  const dateIso = ctx.selectedDate;
  const isToday = dateIso === todayIso;
  const dailyNotes = ctx.dailyNotesMap.get(dateIso) ?? [];
  const primaryDaily = dailyNotes[0] ?? null;
  const pillsHtml = buildCalendarDayPillsHtml(ctx, dateIso);
  const tasksHtml = buildCalendarDayTasksHtml(ctx, dateIso);
  const scheduleHtml = buildCalendarDayScheduleHtml(ctx, dateIso);
  const footerHtml = buildCalendarDayNoteFooterHtml(dailyNotes);

  return `
    <div class="cal-day-layout">
      <div class="cal-day-scroll">
        <div class="cal-day-view">
          <header class="cal-day-header">
            <h1 class="cal-day-heading">
              <span>${escapeHtml(formatFullDate(dateIso))}</span>${
                isToday
                  ? '<span class="cal-day-today-dot" aria-hidden="true"></span><span class="visually-hidden"> (Today)</span>'
                  : ''
              }
            </h1>
            <div class="cal-day-nav">
              ${!isToday ? '<button type="button" class="cal-day-today-link" id="cal-day-today">Today</button>' : ''}
              <button type="button" class="cal-day-nav-btn" id="cal-prev-day" aria-label="Previous day" title="Previous day">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>
              </button>
              <button type="button" class="cal-day-nav-btn" id="cal-next-day" aria-label="Next day" title="Next day">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>
              </button>
            </div>
          </header>

          <div id="cal-day-pills-slot" ${pillsHtml ? '' : 'hidden'}>
            ${pillsHtml}
          </div>

          <hr class="cal-day-divider" />

          <section class="cal-day-tasks-section" id="cal-day-tasks-section" aria-label="Tasks due">
            ${tasksHtml}
          </section>

          <hr class="cal-day-divider" />

          <section class="cal-day-note-section" aria-label="Daily note">
            <div
              id="cal-day-editor-host"
              class="bear-editor-host cal-day-editor-host"
              data-daily-date="${escapeHtml(dateIso)}"
              data-daily-note-path="${primaryDaily ? escapeHtml(primaryDaily.pathLower) : ''}"
            ></div>
            <div class="cal-day-note-footer" id="cal-day-note-footer" ${footerHtml ? '' : 'hidden'}>
              ${footerHtml}
            </div>
          </section>
        </div>
      </div>

      <aside class="cal-day-schedule-panel" id="cal-day-schedule-section" aria-label="Time blocks">
        ${scheduleHtml}
      </aside>
    </div>
  `;
}

// =========================================================================
// 5. Flashcards View (Middle Decks List + Right Study Stage)
// =========================================================================

export interface FlashcardStudyState {
  selectedDeckId: string | null;
  searchQuery: string;
  shuffle: boolean;
  cardOrder: string[]; // array of FlashcardItem.id
  currentIndex: number;
  flipped: boolean;
  reviewedIds: Set<string>;
}

export function buildFlashcardsDecksHtml(
  decks: FlashcardDeck[],
  study: FlashcardStudyState,
): string {
  const parsed = parseSearchQuery(study.searchQuery);
  const activeParsed = parsed.isEmpty ? null : parsed;
  const activeTerms = activeParsed ? activeParsed.includeTerms : [];
  const filtered = decks.filter((d) => {
    if (!activeParsed) return true;
    const tagLower = d.deckTag.toLowerCase();
    const titleLower = d.title.toLowerCase();
    for (const qTag of activeParsed.includeTags) {
      if (!tagMatchesInclude(tagLower, qTag)) return false;
    }
    for (const qTag of activeParsed.excludeTags) {
      if (tagMatchesExclude(tagLower, qTag)) return false;
    }
    for (const term of activeParsed.includeTerms) {
      if (!titleLower.includes(term) && !tagLower.includes(term)) return false;
    }
    for (const term of activeParsed.excludeTerms) {
      if (titleLower.includes(term) || tagLower.includes(term)) return false;
    }
    return true;
  });

  const cardsHtml =
    filtered.length === 0
      ? `<div class="empty-state">
           <div>
             <h2>No flashcard decks</h2>
             <p>${
               activeParsed
                 ? 'No matching decks found.'
                 : 'Add <code>#cards/deck-name</code> and <code>Front :: Back</code> lines, <code>?</code> blocks, or 2-column tables to any note.'
             }</p>
           </div>
         </div>`
      : filtered
          .map((deck) => {
            const isActive = deck.id === study.selectedDeckId;
            const total = deck.cards.length;
            const reviewed = deck.cards.filter((c) => study.reviewedIds.has(c.id)).length;
            const pct = total > 0 ? Math.round((reviewed / total) * 100) : 0;
            const titleHtml =
              activeTerms.length > 0
                ? highlightTextHtml(deck.title, activeTerms)
                : escapeHtml(deck.title);
            const deckTagRes = renderHighlightedTagHtml(deck.deckTag, activeParsed);

            return `
              <div
                role="button"
                tabindex="0"
                class="note-card deck-card ${isActive ? 'active' : ''}"
                data-deck-id="${escapeHtml(deck.id)}"
              >
                <div class="note-card-title-row">
                  <div class="note-card-title">${titleHtml}</div>
                </div>
                <div class="deck-card-sub">
                  ${renderPieProgressSvg(pct, 16)}
                  <span class="project-card-meta-text">${deckTagRes.html} · ${total} ${total === 1 ? 'card' : 'cards'} · ${reviewed} reviewed</span>
                </div>
              </div>
            `;
          })
          .join('');

  return `
    <div class="list-header">
      <div class="list-header-top">
        <button type="button" class="icon-btn mobile-back-btn" id="mobile-to-sidebar" aria-label="Show sidebar">&lsaquo; Menu</button>
        <h2 class="list-heading">Decks (${decks.length})</h2>
        <div class="list-header-actions">
          <button type="button" id="new-note-btn" class="icon-btn compose-btn" title="New Flashcard Deck Note" aria-label="New flashcard deck">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
          </button>
        </div>
      </div>
      <div class="search-wrap">
        <svg class="search-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
        <input
          id="search-input"
          class="search-input"
          type="search"
          placeholder="Search decks or #tags..."
          value="${escapeHtml(study.searchQuery)}"
          aria-label="Search decks or tags"
          autocomplete="off"
        />
        <div id="search-tag-suggest" class="search-tag-suggest" role="listbox" aria-label="Tag suggestions" hidden></div>
      </div>
    </div>
    <div id="sync-banner" class="sync-banner" hidden>
      <span></span>
      <button type="button" id="dismiss-banner-btn" class="icon-btn" style="padding: 0 4px;" aria-label="Dismiss">&times;</button>
    </div>
    <div class="custom-list-scroll" id="decks-list-scroll">
      ${cardsHtml}
    </div>
  `;
}

export function buildFlashcardsStudyHtml(
  deck: FlashcardDeck | null,
  orderedCards: FlashcardItem[],
  study: FlashcardStudyState,
): string {
  if (!deck || orderedCards.length === 0) {
    return `
      <div class="empty-state">
        <div>
          <h2>Select or create a flashcard deck</h2>
          <p>Tag a note with <code>#cards/vocab</code> and add cards using <code>Front :: Back</code>, a standalone <code>?</code> divider, or a 2-column table.</p>
        </div>
      </div>
    `;
  }

  const idx = Math.min(Math.max(0, study.currentIndex), orderedCards.length - 1);
  const card = orderedCards[idx];
  const total = orderedCards.length;
  const reviewedCount = orderedCards.filter((c) => study.reviewedIds.has(c.id)).length;
  const remainingCount = Math.max(0, total - reviewedCount);
  const isCurrentReviewed = study.reviewedIds.has(card.id);

  // Segmented progress track (up to 36 individual segments, else smooth bar)
  const segmentsHtml =
    total <= 36
      ? `<div class="fc-progress-segments" aria-label="Deck progress">
           ${orderedCards
             .map((c, i) => {
               const cls = [
                 'fc-progress-seg',
                 study.reviewedIds.has(c.id) ? 'is-reviewed' : '',
                 i === idx ? 'is-current' : '',
               ]
                 .filter(Boolean)
                 .join(' ');
               return `<button type="button" class="${cls}" data-fc-jump="${i}" title="Card ${i + 1}" aria-label="Jump to card ${i + 1}"></button>`;
             })
             .join('')}
         </div>`
      : `<div class="fc-progress-bar">
           <div class="fc-progress-bar-fill" style="width: ${Math.round(((idx + 1) / total) * 100)}%;"></div>
         </div>`;

  return `
    <div class="fc-toolbar">
      <div class="fc-breadcrumb">
        <button type="button" class="icon-btn mobile-back-btn" id="mobile-to-list" aria-label="Back to decks">&lsaquo; Decks</button>
        <span class="fc-breadcrumb-root">cards</span>
        <span class="cal-breadcrumb-sep" aria-hidden="true">/</span>
        <span class="fc-breadcrumb-current">${escapeHtml(deck.title)}</span>
      </div>
      <div class="fc-toolbar-actions">
        <button type="button" id="fc-shuffle-btn" class="fc-action-btn ${study.shuffle ? 'active' : ''}" aria-pressed="${study.shuffle}">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="16 3 21 3 21 8"/><line x1="4" y1="20" x2="21" y2="3"/><polyline points="21 16 21 21 16 21"/><line x1="15" y1="15" x2="21" y2="21"/><line x1="4" y1="4" x2="9" y2="9"/></svg>
          <span>Shuffle</span>
        </button>
        <button type="button" id="fc-edit-source-btn" class="fc-action-btn" data-open-note-path="${escapeHtml(card.notePathLower)}" data-open-note-line="${card.lineNumber}">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
          <span>Edit Source</span>
        </button>
        <button type="button" id="fc-restart-btn" class="fc-action-btn">Restart</button>
      </div>
    </div>

    <div class="fc-stage-scroll">
      <div class="fc-stage">
        <h1 class="fc-deck-title"><span class="fc-deck-hash" aria-hidden="true">#</span> ${escapeHtml(deck.title)}</h1>
        <div class="fc-deck-tag">#${escapeHtml(deck.deckTag)}</div>

        <div class="fc-progress-row">
          <span class="fc-card-counter">Card ${idx + 1} of ${total}</span>
          ${segmentsHtml}
        </div>

        <div class="fc-card ${study.flipped ? 'is-flipped' : ''}" id="fc-card-surface" role="button" tabindex="0" aria-label="${study.flipped ? 'Card answer shown. Press Space to flip back.' : 'Card prompt shown. Press Space to reveal answer.'}">
          <div class="fc-card-body">
            ${
              !study.flipped
                ? `<div class="fc-card-front" id="fc-front-content"></div>
                   <div class="fc-card-reveal-hint">Press space or click to reveal</div>`
                : `<div class="fc-card-front-small" id="fc-front-content"></div>
                   <div class="fc-card-divider"></div>
                   <div class="fc-card-back" id="fc-back-content"></div>
                   <div class="fc-card-review-actions">
                     <button type="button" id="fc-toggle-reviewed-btn" class="fc-review-pill ${isCurrentReviewed ? 'is-reviewed' : ''}">
                       ${isCurrentReviewed ? '✓ Reviewed' : 'Mark Reviewed'}
                     </button>
                   </div>`
            }
          </div>
          <div class="fc-card-controls">
            <button type="button" class="fc-kbd-btn" id="fc-prev-btn"><kbd>&larr;</kbd> Previous</button>
            <span class="fc-kbd-sep">&middot;</span>
            <button type="button" class="fc-kbd-btn" id="fc-flip-btn"><kbd>Space</kbd> Flip</button>
            <span class="fc-kbd-sep">&middot;</span>
            <button type="button" class="fc-kbd-btn" id="fc-next-btn"><kbd>&rarr;</kbd> Next</button>
            <span class="fc-kbd-sep">&middot;</span>
            <button type="button" class="fc-kbd-btn" id="fc-edit-key-btn" data-open-note-path="${escapeHtml(card.notePathLower)}" data-open-note-line="${card.lineNumber}"><kbd>E</kbd> Edit Note</button>
          </div>
        </div>

        <div class="fc-footer-stats">
          <span>Reviewed: ${reviewedCount}</span>
          <span>&middot;</span>
          <span>Remaining: ${remainingCount}</span>
          <span>&middot;</span>
          <span>Shuffle: ${study.shuffle ? 'On' : 'Off'}</span>
        </div>

        <button
          type="button"
          class="fc-edit-card-btn"
          data-open-note-path="${escapeHtml(card.notePathLower)}"
          data-open-note-line="${card.lineNumber}"
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
          <span>Edit this card in source note</span>
        </button>
      </div>
    </div>
  `;
}

export async function hydrateFlashcardMarkdown(card: FlashcardItem, flipped: boolean): Promise<void> {
  const frontEl = document.getElementById('fc-front-content');
  if (frontEl) {
    const frontHtml = card.front.includes('\n')
      ? await marked.parse(card.front)
      : await marked.parseInline(card.front);
    await safeSetHTML(frontEl, frontHtml);
  }
  if (flipped) {
    const backEl = document.getElementById('fc-back-content');
    if (backEl) {
      const backHtml = card.back.includes('\n')
        ? await marked.parse(card.back)
        : await marked.parseInline(card.back);
      await safeSetHTML(backEl, backHtml);
    }
  }
}

export function parseInitialCalendarYM(iso: string): { year: number; month: number } {
  const p = parsePlainDate(iso);
  if (p) return { year: p.year, month: p.month };
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1 };
}
