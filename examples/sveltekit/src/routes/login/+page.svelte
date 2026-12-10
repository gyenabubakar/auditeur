<script lang="ts">
  import { Button } from '#lib/components/ui/button/index.js';
  import * as Card from '#lib/components/ui/card/index.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import { Label } from '#lib/components/ui/label/index.js';
  import type { PageProps } from './$types';

  let { form }: PageProps = $props();
</script>

<svelte:head><title>Sign in · Acme</title></svelte:head>

<Card.Root class="mx-auto mt-16 max-w-md">
  <Card.Header>
    <Card.Title>Sign in to Acme</Card.Title>
    <Card.Description>
      Members only: ada@example.com (admin), grace@example.com (editor) or alan@example.com
      (viewer). The first time, sign up with the email and a password of 8 characters or more.
    </Card.Description>
  </Card.Header>
  <Card.Content>
    <form method="POST" action="?/signIn" class="flex flex-col gap-4">
      <div class="flex flex-col gap-1.5">
        <Label for="email">Email</Label>
        <Input id="email" name="email" type="email" autocomplete="email" required />
      </div>
      <div class="flex flex-col gap-1.5">
        <Label for="password">Password</Label>
        <Input id="password" name="password" type="password" autocomplete="current-password" required />
      </div>
      {#if form?.message}
        <p role="alert" class="text-destructive text-sm">{form.message}</p>
      {/if}
      <div class="flex gap-2">
        <Button type="submit">Sign in</Button>
        <Button type="submit" variant="outline" formaction="?/signUp">Sign up</Button>
      </div>
    </form>
  </Card.Content>
</Card.Root>
