<script lang="ts">
  /*
   * One change on its way from the app to the write-ahead log, and what can still be seen at each place. Still, so it
   * needs no client directive.
   */
  const PLACES = [
    {
      name: 'Your code',
      sees: 'Ada made Lin an admin of Acme',
      code: false,
      missing: 'Misses changes made outside your code',
      methods: ['audit table', 'Auditeur'],
    },
    {
      name: 'The SQL statement',
      sees: "update members set role = 'admin' where id = 'usr_lin'",
      code: true,
      missing: 'No Ada: only the login your app uses for everyone',
      methods: ['pgAudit'],
    },
    {
      name: 'The row',
      sees: 'members · usr_lin · role: member → admin',
      code: true,
      missing: 'No Ada, unless your code sets her ID in the transaction',
      methods: ['trigger', 'history table'],
    },
    {
      name: 'The write-ahead log, after commit',
      sees: 'members · usr_lin · role: admin',
      code: true,
      missing: 'No Ada, and by default no old role',
      methods: ['CDC'],
    },
  ];
</script>

<ol class="places">
  {#each PLACES as place (place.name)}
    <li>
      <div class="what">
        <p class="name">{place.name}</p>
        <p class="sees" class:mono={place.code}>{place.sees}</p>
        <p class="missing">{place.missing}</p>
      </div>
      <p class="methods mono">
        {#each place.methods as method (method)}
          <span class:auditeur={method === 'Auditeur'}>{method}</span>
        {/each}
      </p>
    </li>
  {/each}
</ol>

<style>
  .places {
    display: grid;
    gap: 1.25rem;
    max-width: 40rem;
    margin: 0 auto;
    padding: 0;
    list-style: none;
    container-type: inline-size;
  }

  .mono {
    font-family: var(--font-mono);
  }

  .places > li {
    position: relative;
    display: grid;
    grid-template-columns: minmax(0, 1fr) 8.5rem;
    align-items: center;
    gap: 1rem;
    margin: 0;
    padding: 0.75rem;
    border: 1px solid var(--border);
    background: var(--card);
  }

  /* The way to the next place. */
  li:not(:last-child)::after {
    content: '';
    position: absolute;
    top: 100%;
    left: 1.5rem;
    height: 1.25rem;
    border-left: 1.5px solid var(--muted-foreground);
  }

  p {
    margin: 0;
  }

  .name {
    font-size: 12px;
    font-weight: 500;
    color: var(--muted-foreground);
  }

  .sees {
    margin-top: 0.25rem;
    font-size: 13.5px;
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  .sees.mono {
    font-size: 12px;
    font-weight: 500;
  }

  .missing {
    margin-top: 0.25rem;
    font-size: 12px;
    color: var(--muted-foreground);
  }

  .methods {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.3rem;
    font-size: 11.5px;
  }

  .methods span {
    padding: 0.05rem 0.4rem;
    border: 1px solid var(--foreground);
    color: var(--foreground);
  }

  .methods .auditeur {
    border-color: var(--ch-a);
    color: var(--ch-a);
  }

  @container (max-width: 28rem) {
    .places > li {
      grid-template-columns: minmax(0, 1fr);
      gap: 0.6rem;
    }

    .methods {
      flex-flow: row wrap;
    }
  }
</style>
