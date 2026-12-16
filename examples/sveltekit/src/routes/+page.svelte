<script lang="ts">
  import { Button } from '#lib/components/ui/button/index.js';
  import * as Card from '#lib/components/ui/card/index.js';
  import { Label } from '#lib/components/ui/label/index.js';
  import * as Table from '#lib/components/ui/table/index.js';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();

  const select = 'border-input bg-background h-9 rounded-md border px-3 text-sm';
</script>

<svelte:head><title>Members · Acme</title></svelte:head>

<div class="flex flex-col gap-6">
  <header class="flex flex-col gap-1">
    <h1 class="text-2xl font-semibold">Members</h1>
    <p class="text-muted-foreground text-sm">
      Every role change is written to the audit log with the change. A refused one is logged too.
    </p>
  </header>

  <Card.Root>
    <Card.Header>
      <Card.Title>Change a role</Card.Title>
      <Card.Description>Only admins can. Try it as a viewer: it is refused and logged.</Card.Description>
    </Card.Header>
    <Card.Content>
      <form method="POST" action="?/changeRole" class="flex flex-wrap items-end gap-3">
        <div class="flex flex-col gap-1.5">
          <Label for="member">Member</Label>
          <select id="member" name="memberId" class={select}>
            {#each data.members as member (member.id)}
              <option value={member.id}>{member.name}</option>
            {/each}
          </select>
        </div>
        <div class="flex flex-col gap-1.5">
          <Label for="role">New role</Label>
          <select id="role" name="role" class={select}>
            <option>viewer</option>
            <option>editor</option>
            <option>admin</option>
          </select>
        </div>
        <Button type="submit">Save</Button>
        <Button href="/audit?filter=action%3Amember.*" variant="link">See role changes in the log</Button>
      </form>
      {#if form?.message}
        <p role="status" class="mt-3 text-sm">{form.message}</p>
      {/if}
    </Card.Content>
  </Card.Root>

  <div class="rounded-md border">
    <Table.Root aria-label="Members">
      <Table.Header>
        <Table.Row>
          <Table.Head scope="col">Name</Table.Head>
          <Table.Head scope="col">Email</Table.Head>
          <Table.Head scope="col">Role</Table.Head>
        </Table.Row>
      </Table.Header>
      <Table.Body>
        {#each data.members as member (member.id)}
          <Table.Row>
            <Table.Cell class="font-medium">{member.name}</Table.Cell>
            <Table.Cell>{member.email}</Table.Cell>
            <Table.Cell>{member.role}</Table.Cell>
          </Table.Row>
        {/each}
      </Table.Body>
    </Table.Root>
  </div>
</div>
