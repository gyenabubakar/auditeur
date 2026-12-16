import {
  elementScroll,
  observeElementOffset,
  observeElementRect,
  observeWindowOffset,
  observeWindowRect,
  Virtualizer,
  windowScroll,
} from '@tanstack/virtual-core';
import type { VirtualItem } from '@tanstack/virtual-core';
import type { AuditEntryDTO } from 'auditeur';
import type { AuditLogState } from './audit-log.svelte.js';

type Scroller = Element | Window;
type OnWindow = Virtualizer<Window, HTMLElement>;
type OnElement = Virtualizer<Element, HTMLElement>;

export interface AuditLogRowsOptions {
  /** Each row's height in pixels, before it is measured. Defaults to 40. */
  rowHeight?: number;
  /** Rows rendered beyond each edge of the view. Defaults to 8. */
  overscan?: number;
  /** How many rows before the last loaded one the next page starts to load. Defaults to 10. */
  loadAhead?: number;
}

/** A row to render: its entry, its index in `log.entries`, and a key for `{#each}`. */
export interface AuditLogRow {
  readonly entry: AuditEntryDTO;
  readonly index: number;
  readonly key: string;
}

/**
 * The nearest parent that scrolls, or the window when the page itself does. A parent counts only
 * once its content overflows it: `overflow-x: hidden` alone makes `overflow-y` compute to `auto`,
 * on a parent that grows with the table and never scrolls.
 */
function scrollerOf(node: Element): Scroller {
  for (
    let parent = node.parentElement;
    parent && parent !== document.body;
    parent = parent.parentElement
  ) {
    const scrolls = /auto|scroll|overlay/.test(getComputedStyle(parent).overflowY);

    if (scrolls && parent.scrollHeight > parent.clientHeight) return parent;
  }

  return window;
}

/** How far `node` is from the top of what `scroller` scrolls. */
function offsetIn(node: Element, scroller: Scroller): number {
  const top = node.getBoundingClientRect().top;

  if (scroller instanceof Window) return top + window.scrollY;

  return top - scroller.getBoundingClientRect().top + scroller.scrollTop;
}

/**
 * The rows of a long audit log, for a table of your own: only the rows in view, and a few around
 * them, are in `items`, so 10,000 loaded entries stay fast. It follows whatever scrolls the table,
 * the window or a parent, and loads the next page as the reader nears the end.
 *
 * Make it while a component initializes, as it runs effects. Render `items` between two spacer
 * rows of `before` and `after` pixels, attach `attach` to the element that holds the rows (a
 * `<tbody>`), and `measure` to each row. A sticky `<thead>` in the same table is kept clear of.
 */
export class AuditLogRows {
  items = $state.raw<AuditLogRow[]>([]);
  /** Heights of the spacer rows before and after the rendered ones. */
  before = $state(0);
  after = $state(0);

  readonly #log: AuditLogState;
  readonly #virtualizer: Virtualizer<Scroller, HTMLElement>;
  #scroller: Scroller | null = null;
  #virtualItems = $state.raw<VirtualItem[]>([]);

  constructor(log: AuditLogState, options: AuditLogRowsOptions = {}) {
    const rowHeight = options.rowHeight ?? 40;
    const loadAhead = options.loadAhead ?? 10;

    this.#log = log;
    this.#virtualizer = new Virtualizer<Scroller, HTMLElement>({
      count: 0,
      getScrollElement: () => this.#scroller,
      estimateSize: () => rowHeight,
      overscan: options.overscan ?? 8,
      getItemKey: (index) => log.entries[index]?.id ?? index,
      // Measures rows in the next frame: else the browser reports a ResizeObserver loop.
      useAnimationFrameWithResizeObserver: true,
      observeElementRect: (instance, callback) => {
        if (instance.scrollElement instanceof Window) {
          return observeWindowRect(instance as OnWindow, callback);
        }

        return observeElementRect(instance as OnElement, callback);
      },
      observeElementOffset: (instance, callback) => {
        if (instance.scrollElement instanceof Window) {
          return observeWindowOffset(instance as OnWindow, callback);
        }

        return observeElementOffset(instance as OnElement, callback);
      },
      scrollToFn: (offset, scrollOptions, instance) => {
        if (instance.scrollElement instanceof Window) {
          windowScroll(offset, scrollOptions, instance as OnWindow);
        } else {
          elementScroll(offset, scrollOptions, instance as OnElement);
        }
      },
      onChange: () => this.#read(),
    });

    $effect(() => {
      this.#set({ count: log.entries.length });
    });

    // Near the end of the loaded rows, the next page loads on its own.
    $effect(() => {
      const last = this.#virtualItems.at(-1);
      const near = last !== undefined && last.index >= log.entries.length - loadAhead;

      if (near && log.hasMore && !log.loading && !log.error) void log.loadMore();
    });
  }

  /** Attach to the element that holds the rows: finds what scrolls it, and keeps up with it. */
  readonly attach = (body: HTMLElement): (() => void) => {
    // A sticky header covers the top of what scrolls: rows scrolled to stop below it.
    const header = body.closest('table')?.querySelector('thead');
    // Content above the table, such as filter chips, moves it down; loaded rows can make a
    // parent start to scroll.
    const resize = new ResizeObserver(() => requestAnimationFrame(place));
    const place = () => {
      const scroller = scrollerOf(body);
      const scrollMargin = offsetIn(body, scroller);
      const scrollPaddingStart = header?.offsetHeight ?? 0;
      const { options } = this.#virtualizer;

      if (scroller !== this.#scroller) {
        this.#scroller = scroller;
        if (scroller instanceof Element) resize.observe(scroller);
      } else if (
        scrollMargin === options.scrollMargin &&
        scrollPaddingStart === options.scrollPaddingStart
      ) {
        // Rows loading below do not move the table, so they set nothing and do not loop.
        return;
      }

      this.#set({ scrollMargin, scrollPaddingStart });
    };

    place();
    resize.observe(document.documentElement);
    resize.observe(body);

    const unmount = this.#virtualizer._didMount();

    return () => {
      resize.disconnect();
      unmount();
    };
  };

  /** Attach to each row, so rows of another height are placed right. */
  readonly measure = (row: HTMLElement): void => {
    this.#virtualizer.measureElement(row);
  };

  /** Scrolls until the row at `index` is in view, below a sticky header. */
  scrollToIndex(index: number): void {
    this.#virtualizer.scrollToIndex(index);
  }

  #set(options: Partial<Virtualizer<Scroller, HTMLElement>['options']>): void {
    this.#virtualizer.setOptions({ ...this.#virtualizer.options, ...options });
    this.#virtualizer._willUpdate();
    this.#read();
  }

  #read(): void {
    const virtualizer = this.#virtualizer;
    const items = virtualizer.getVirtualItems();
    const margin = virtualizer.options.scrollMargin;
    const first = items[0];
    const last = items.at(-1);

    const entries = this.#log.entries;

    this.#virtualItems = items;
    this.items = items.flatMap((item) => {
      const entry = entries[item.index];

      return entry === undefined ? [] : [{ entry, index: item.index, key: entry.id }];
    });
    this.before = first ? first.start - margin : 0;
    this.after = last ? virtualizer.getTotalSize() - (last.end - margin) : 0;
  }
}
