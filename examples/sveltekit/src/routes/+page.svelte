<script lang="ts">
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();
</script>

<main>
  <h1>Members</h1>

  <form method="POST">
    <label>
      Acting as
      <select name="actingAs">
        {#each data.members as member (member.id)}
          <option value={member.id}>{member.name} ({member.role})</option>
        {/each}
      </select>
    </label>
    <label>
      Change
      <select name="memberId">
        {#each data.members as member (member.id)}
          <option value={member.id}>{member.name}</option>
        {/each}
      </select>
    </label>
    <label>
      to
      <select name="role">
        <option>viewer</option>
        <option>editor</option>
        <option>admin</option>
      </select>
    </label>
    <button>Save</button>
  </form>

  {#if form?.message}
    <p role="status">{form.message}</p>
  {/if}

  <h2>Audit log</h2>
  <p>
    Unsealed entries: {data.health.pending}
    {#if data.health.problems.length > 0}
      · Problems: {data.health.problems.join('; ')}
    {/if}
  </p>
  <p>
    Chain: {data.verified.ok ? 'verified' : 'NOT verified'}, {data.verified.checked} entries and
    {data.verified.checkpoints} signed checkpoints
    {#each data.verified.problems as problem (JSON.stringify(problem))}
      · {problem.kind}
    {/each}
  </p>

  <table>
    <thead>
      <tr>
        <th>Recorded</th>
        <th>Action</th>
        <th>Actor</th>
        <th>Member</th>
        <th>Outcome</th>
        <th>Changed</th>
        <th>Sequence</th>
      </tr>
    </thead>
    <tbody>
      {#each data.entries as entry (entry.id)}
        <tr>
          <td>{entry.recordedAt}</td>
          <td>{entry.action}</td>
          <td>{entry.actorId}</td>
          <td>{entry.targetId}</td>
          <td>{entry.outcome}</td>
          <td>{entry.changedFields.join(', ')}</td>
          <td>{entry.sequence ?? 'not sealed yet'}</td>
        </tr>
      {/each}
    </tbody>
  </table>
</main>

<style>
  main {
    font-family: system-ui, sans-serif;
    max-width: 60rem;
    margin: 2rem auto;
    padding: 0 1rem;
  }

  form {
    display: flex;
    gap: 1rem;
    align-items: end;
    flex-wrap: wrap;
  }

  label {
    display: grid;
    gap: 0.25rem;
  }

  table {
    width: 100%;
    border-collapse: collapse;
    font-variant-numeric: tabular-nums;
  }

  th,
  td {
    text-align: left;
    padding: 0.4rem;
    border-bottom: 1px solid #ddd;
  }
</style>
