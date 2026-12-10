import type { AuditTranslation } from './translation-types.js';

export const fr: AuditTranslation = {
  log: {
    filter: {
      label: 'Filtre',
      placeholder: 'actor:ada@example.com outcome:denied created:2026-03',
      remove: (term) => `Retirer ${term}`,
    },
    presets: { button: 'Questions', list: 'Questions enregistrées' },
    export: {
      button: (format) => `Exporter en ${format.toUpperCase()}`,
      failed: "L'export a échoué",
    },
    columns: {
      occurredAt: 'Quand',
      recordedAt: 'Enregistré',
      actor: 'Qui',
      action: 'Action',
      description: "Ce qui s'est passé",
      outcome: 'Résultat',
      target: 'Sur',
      affectedUser: 'Personne concernée',
      changes: 'Modifications',
      country: 'Pays',
      requestId: 'Requête',
    },
    table: {
      label: "Journal d'audit",
      retry: 'Réessayer',
      failed: "Le journal d'audit n'a pas pu être chargé",
      moreFailed: "Les entrées suivantes n'ont pas pu être chargées.",
    },
    outcome: { allowed: 'Autorisé', denied: 'Refusé' },
    actor: {
      anonymous: 'Une personne non connectée',
      impersonating: 'en tant que',
      onBehalfOf: 'pour',
      issuedBy: 'créée par',
      apiKey: 'Clé API',
    },
    hidden: { pii: 'masqué', sensitive: 'masqué', erased: 'effacé' },
    empty: {
      none: "Rien n'a encore été journalisé.",
      noMatch: 'Aucune entrée ne correspond à ce filtre.',
      clear: 'Effacer le filtre',
    },
    pagination: {
      loaded: (count) => `${count} ${count < 2 ? 'entrée' : 'entrées'}`,
    },
    loading: "Chargement du journal d'audit",
    detail: {
      close: 'Fermer',
      occurredAt: 'Quand',
      recordedAt: 'Enregistré',
      outcome: 'Résultat',
      reason: 'Motif',
      actor: 'Qui',
      affectedUser: 'Personne concernée',
      target: 'Sur',
      origin: 'Origine',
      request: 'Requête',
      sameRequest: 'Tout afficher pour cette requête',
      seal: 'Scellement',
      sealed: (sequence, at) => `Scellée sous le n° ${sequence} le ${at}`,
      unsealed: 'Pas encore scellée',
      changes: 'Modifications',
      metadata: 'Détails',
    },
    diff: { field: 'Champ', before: 'Avant', after: 'Après' },
  },
  streams: {
    list: {
      label: 'Flux de journal',
      destination: 'Destination',
      filter: 'Entrées',
      allEntries: 'Toutes les entrées',
      status: 'État',
      lastDelivery: 'Dernier envoi',
      never: 'Pas encore',
      actions: 'Actions',
      pause: 'Suspendre',
      resume: 'Reprendre',
      test: 'Envoyer un test',
      testSent: 'Test envoyé',
      remove: 'Supprimer',
      confirmRemove: 'Supprimer définitivement',
      empty: 'Aucun flux pour le moment.',
    },
    status: { active: 'En service', paused: 'Suspendu', failing: 'En échec' },
    health: {
      healthy: 'Tous les flux sont envoyés.',
      failing: (destination, failures) =>
        `${destination} : ${failures} ${failures < 2 ? 'tentative échouée' : 'tentatives échouées'}`,
      nextTry: 'Prochain essai',
    },
    create: {
      title: 'Nouveau flux',
      type: 'Destination',
      filter: 'Seulement les entrées correspondant à',
      filterPlaceholder: 'Toutes les entrées, ou un filtre comme action:member.*',
      submit: 'Créer le flux',
      secretNote: "Enregistré chiffré. Il n'est plus jamais affiché.",
    },
    destinations: {
      webhook: { label: 'Webhook', fields: { url: 'URL', secret: 'Secret de signature' } },
      datadog: { label: 'Datadog', fields: { apiKey: 'Clé API', site: 'Site' } },
      splunk: {
        label: 'Splunk',
        fields: { url: 'URL du HTTP Event Collector', token: 'Jeton', index: 'Index' },
      },
      s3: {
        label: 'Amazon S3',
        fields: {
          bucket: 'Bucket',
          region: 'Région',
          accessKeyId: "ID de clé d'accès",
          secretAccessKey: "Clé d'accès secrète",
          prefix: 'Préfixe des clés',
        },
      },
      otlp: { label: 'OpenTelemetry (OTLP)', fields: { url: 'Point de terminaison des logs' } },
    },
  },
  filterErrors: {
    notAFilter: (token) =>
      `« ${token} » n’est pas un filtre. Il n’y a pas de recherche en texte libre : utilisez key:value, par exemple actor:ada@example.com`,
    unknownKey: (key) => `Il n’existe pas de filtre « ${key}: »`,
    noValue: (key) => `${key}: attend une valeur`,
    controlCharacters: (key) =>
      `${key}: les valeurs ne peuvent pas contenir de caractères de contrôle`,
    badValue: {
      sealed: (value) => `sealed: vaut true ou false, pas « ${value} »`,
      actor_type: (value) =>
        `actor_type: vaut user, api_key, system, agent, impersonation ou anonymous, pas « ${value} »`,
      outcome: (value) => `outcome: vaut allowed ou denied, pas « ${value} »`,
      country: (value) => `country: s’écrit avec deux majuscules, comme GH, pas « ${value} »`,
      action: (value) =>
        `action: est une action comme member.role_updated, ou une catégorie comme member.*, pas « ${value} »`,
      created: (value) =>
        `created: accepte 2026, 2026-03, 2026-03-12, une heure, une plage comme a..b, ou >=a, pas « ${value} »`,
    },
    emptyRange: () => 'created: la plage se termine avant de commencer',
    unclosedQuote: 'Une valeur entre guillemets n’est pas fermée',
  },
};
