<script lang="ts">
  import type { Redacted } from 'auditeur';
  import { Badge } from '#lib/components/ui/badge/index.js';
  import { useText } from './text.js';

  let { value }: { value: Redacted } = $props();

  const text = useText();
</script>

<Badge variant="outline" class="text-muted-foreground font-normal">
  {text.hidden[value.$redacted]}
</Badge>
