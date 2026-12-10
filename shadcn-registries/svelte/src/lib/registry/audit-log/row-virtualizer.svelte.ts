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

type Scroller = Element | Window;
type OnWindow = Virtualizer<Window, HTMLElement>;
type OnElement = Virtualizer<Element, HTMLElement>;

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
 * Keeps only the rows in view, and a few around them, in the page. It follows whatever
 * scrolls the table, the window or a parent, so the table never scrolls on its own.
 */
export class RowVirtualizer {
  items = $state.raw<VirtualItem[]>([]);
  /** Heights of the spacer rows before and after the rendered ones. */
  before = $state(0);
  after = $state(0);

  readonly #virtualizer: Virtualizer<Scroller, HTMLElement>;
  #scroller: Scroller | null = null;

  constructor(keyOf: (index: number) => string | number) {
    this.#virtualizer = new Virtualizer<Scroller, HTMLElement>({
      count: 0,
      getScrollElement: () => this.#scroller,
      // The table's rows are one line, 40px: measuring then changes nothing.
      estimateSize: () => 40,
      overscan: 8,
      getItemKey: keyOf,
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
      scrollToFn: (offset, options, instance) => {
        if (instance.scrollElement instanceof Window) {
          windowScroll(offset, options, instance as OnWindow);
        } else {
          elementScroll(offset, options, instance as OnElement);
        }
      },
      onChange: () => this.#read(),
    });
  }

  /** Attach to the table body: finds what scrolls it, and keeps its offset current. */
  readonly attach = (body: HTMLElement): (() => void) => {
    // The sticky header covers the top of what scrolls: rows scrolled to stop below it.
    const header = body.parentElement?.querySelector('thead');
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

  readonly measure = (row: HTMLElement): void => {
    this.#virtualizer.measureElement(row);
  };

  setCount(count: number): void {
    this.#set({ count });
  }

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

    this.items = items;
    this.before = first ? first.start - margin : 0;
    this.after = last ? virtualizer.getTotalSize() - (last.end - margin) : 0;
  }
}
