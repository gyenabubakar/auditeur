<script lang="ts">
  import { onMount } from 'svelte';
  import type { Snippet } from 'svelte';

  /*
   * The player under a stepped figure: previous, a dot per step, next, and play/pause. It plays on its own while
   * the figure is on screen, unless the reader prefers reduced motion; any click on a step stops it.
   */
  interface Props {
    /** One title per step, for the dots' labels. */
    titles: string[];
    step: number;
    /** Milliseconds per step. */
    every?: number;
    children: Snippet;
  }

  let { titles, step = $bindable(0), every = 3200, children }: Props = $props();

  let playing = $state(true);
  let root: HTMLElement;

  function go(to: number) {
    step = (to + titles.length) % titles.length;
  }

  function pick(to: number) {
    playing = false;
    go(to);
  }

  onMount(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) playing = false;

    let visible = false;
    const observer = new IntersectionObserver(
      (entries) => (visible = entries.some((entry) => entry.isIntersecting)),
      { threshold: 0.4 },
    );
    observer.observe(root);

    const timer = setInterval(() => {
      if (playing && visible) go(step + 1);
    }, every);

    return () => {
      clearInterval(timer);
      observer.disconnect();
    };
  });
</script>

<div class="steps" bind:this={root}>
  {@render children()}

  <div class="controls">
    <button type="button" onclick={() => pick(step - 1)} aria-label="Previous step">←</button>
    <div class="dots">
      {#each titles as title, index (index)}
        <button
          type="button"
          class:on={index === step}
          aria-label={`Step ${index + 1}: ${title}`}
          aria-current={index === step ? 'step' : undefined}
          onclick={() => pick(index)}
        ></button>
      {/each}
    </div>
    <button type="button" onclick={() => pick(step + 1)} aria-label="Next step">→</button>
    <button type="button" class="play" onclick={() => (playing = !playing)}>{playing ? 'pause' : 'play'}</button>
  </div>
</div>

<style>
  .controls {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin-top: 1.1rem;
  }

  .controls button {
    font-family: var(--font-mono);
    font-size: 11.5px;
    padding: 0.15rem 0.5rem;
    border: 1px solid var(--border);
    background: var(--card);
    color: var(--foreground);
    cursor: pointer;
  }

  .controls button:hover {
    border-color: var(--muted-foreground);
  }

  .controls button:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: 1px;
  }

  .dots {
    display: flex;
    gap: 0.3rem;
  }

  .dots button {
    width: 0.6rem;
    height: 0.6rem;
    padding: 0;
  }

  .dots button.on {
    background: var(--ch-e);
    border-color: var(--ch-e);
  }

  .play {
    margin-left: auto;
  }
</style>
