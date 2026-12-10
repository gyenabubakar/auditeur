import type { AuditTranslation } from './translation-types.js';

export const ja: AuditTranslation = {
  log: {
    filter: {
      label: 'フィルター',
      placeholder: 'actor:ada@example.com outcome:denied created:2026-03',
      remove: (term) => `${term}を削除`,
    },
    presets: { button: 'クエリ', list: '保存したクエリ' },
    export: {
      button: (format) => `${format.toUpperCase()}をエクスポート`,
      failed: 'エクスポートに失敗しました',
    },
    columns: {
      occurredAt: '日時',
      recordedAt: '記録日時',
      actor: '実行者',
      action: 'アクション',
      description: '内容',
      outcome: '結果',
      target: '対象',
      affectedUser: '影響を受けたユーザー',
      changes: '変更',
      country: '国',
      requestId: 'リクエスト',
    },
    table: {
      label: '監査ログ',
      retry: '再試行',
      failed: '監査ログを読み込めませんでした',
      moreFailed: 'これ以上のエントリを読み込めませんでした。',
    },
    outcome: { allowed: '許可', denied: '拒否' },
    actor: {
      anonymous: '未ログインのユーザー',
      impersonating: '代理ログイン:',
      onBehalfOf: '代行:',
      issuedBy: '発行者:',
      apiKey: 'APIキー',
    },
    hidden: { pii: '非表示', sensitive: '非表示', erased: '消去済み' },
    empty: {
      none: 'まだ何も記録されていません。',
      noMatch: 'このフィルターに一致するエントリはありません。',
      clear: 'フィルターをクリア',
    },
    pagination: {
      loaded: (count) => `${count}件のエントリ`,
    },
    loading: '監査ログを読み込んでいます',
    detail: {
      close: '閉じる',
      occurredAt: '日時',
      recordedAt: '記録日時',
      outcome: '結果',
      reason: '理由',
      actor: '実行者',
      affectedUser: '影響を受けたユーザー',
      target: '対象',
      origin: '発信元',
      request: 'リクエスト',
      sameRequest: 'このリクエストのすべてを表示',
      seal: '封印',
      sealed: (sequence, at) => `${at}に#${sequence}として封印されました`,
      unsealed: 'まだ封印されていません',
      changes: '変更',
      metadata: '詳細',
    },
    diff: { field: 'フィールド', before: '変更前', after: '変更後' },
  },
  streams: {
    list: {
      label: 'ログストリーム',
      destination: '送信先',
      filter: 'エントリ',
      allEntries: 'すべてのエントリ',
      status: 'ステータス',
      lastDelivery: '最終配信',
      never: 'まだありません',
      actions: '操作',
      pause: '一時停止',
      resume: '再開',
      test: 'テストを送信',
      testSent: 'テストを配信しました',
      remove: '削除',
      confirmRemove: '完全に削除',
      empty: 'ストリームはまだありません。',
    },
    status: { active: '配信中', paused: '一時停止中', failing: 'エラー' },
    health: {
      healthy: 'すべてのストリームが配信中です。',
      failing: (destination, failures) => `${destination}: ${failures}回の失敗`,
      nextTry: '次の試行',
    },
    create: {
      title: '新しいストリーム',
      type: '送信先',
      filter: '一致するエントリのみ',
      filterPlaceholder: 'すべてのエントリ、または action:member.* のようなフィルター',
      submit: 'ストリームを作成',
      secretNote: '暗号化して保存されます。再表示されることはありません。',
    },
    destinations: {
      webhook: { label: 'Webhook', fields: { url: 'URL', secret: '署名シークレット' } },
      datadog: { label: 'Datadog', fields: { apiKey: 'APIキー', site: 'サイト' } },
      splunk: {
        label: 'Splunk',
        fields: { url: 'HTTP Event CollectorのURL', token: 'トークン', index: 'インデックス' },
      },
      s3: {
        label: 'Amazon S3',
        fields: {
          bucket: 'バケット',
          region: 'リージョン',
          accessKeyId: 'アクセスキーID',
          secretAccessKey: 'シークレットアクセスキー',
          prefix: 'キーのプレフィックス',
        },
      },
      otlp: { label: 'OpenTelemetry (OTLP)', fields: { url: 'ログのエンドポイント' } },
    },
  },
  filterErrors: {
    notAFilter: (token) =>
      `「${token}」はフィルターではありません。フリーテキスト検索はありません。key:value の形式で入力してください（例: actor:ada@example.com）`,
    unknownKey: (key) => `「${key}:」というフィルターはありません`,
    noValue: (key) => `${key}: には値が必要です`,
    controlCharacters: (key) => `${key}: の値には制御文字を含められません`,
    badValue: {
      sealed: (value) =>
        `sealed: には true または false を指定できます。「${value}」は指定できません`,
      actor_type: (value) =>
        `actor_type: には user、api_key、system、agent、impersonation、anonymous のいずれかを指定できます。「${value}」は指定できません`,
      outcome: (value) =>
        `outcome: には allowed または denied を指定できます。「${value}」は指定できません`,
      country: (value) =>
        `country: には GH のような大文字2文字を指定します。「${value}」は指定できません`,
      action: (value) =>
        `action: には member.role_updated のようなアクション、または member.* のようなカテゴリを指定します。「${value}」は指定できません`,
      created: (value) =>
        `created: には 2026、2026-03、2026-03-12、時刻、a..b のような範囲、または >=a を指定できます。「${value}」は指定できません`,
    },
    emptyRange: () => 'created: 範囲の終わりが始まりより前になっています',
    unclosedQuote: '引用符で囲んだ値が閉じられていません',
  },
};
