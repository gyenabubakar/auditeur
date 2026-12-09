<script lang="ts">
  import type { PageProps } from './$types';

  let { form }: PageProps = $props();
</script>

<main>
  <h1>Sign in</h1>
  <p>
    Members only: ada@example.com (admin), grace@example.com (editor) or alan@example.com
    (viewer). The first time, sign up with the email and a password of 8 characters or more.
  </p>

  <form method="POST" action="?/signIn">
    <label>
      Email
      <input name="email" type="email" autocomplete="email" required />
    </label>
    <label>
      Password
      <input name="password" type="password" autocomplete="current-password" required />
    </label>
    <button>Sign in</button>
    <button formaction="?/signUp">Sign up</button>
  </form>

  {#if form?.message}
    <p role="alert">{form.message}</p>
  {/if}
</main>

<style>
  main {
    font-family: system-ui, sans-serif;
    max-width: 30rem;
    margin: 2rem auto;
    padding: 0 1rem;
  }

  form {
    display: grid;
    gap: 1rem;
  }

  label {
    display: grid;
    gap: 0.25rem;
  }
</style>
